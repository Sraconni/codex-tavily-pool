"""One-way, offline move from TavilyCodex. Only the manager runs this at startup."""
from contextlib import ExitStack, closing, contextmanager
import ctypes as ct
from ctypes import wintypes as wt
import hashlib
import json
import os
import shutil
import sqlite3
import stat

import manage as m
import server

OLD = m.PREVIOUS
RUNTIMES = OLD / 'runtime'
DATA = m.ROOT
STAGE = server.APP_DIR / '.migrating'
JOURNAL = server.APP_DIR / '.migration.dpapi'
DB = 'health.sqlite3'
SIDECARS = {DB + suffix for suffix in ('-wal', '-shm', '-journal')}
COPY = {'pool.dpapi', 'manager-usage.dpapi', m.SKILLSTATE.name}
RECORDS = {m.RECEIPT.name, m.BACKUP.name}
INPUTS = COPY | RECORDS | {DB} | SIDECARS
OUTPUTS = COPY | {m.RECEIPT.name, DB}
DEBUG = {'server.py', 'before-switch/config.toml', 'before-switch/AGENTS.md'}


class Stop(Exception):
    """Only fixed error codes cross the process boundary."""


def check(ok, reason='invalid'):
    if not ok:
        raise Stop(reason)


def regular(path, folder=False):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    check(not info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    check(stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    return True


def fingerprint(path):
    if not regular(path):
        return None
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def inventory(directory, names):
    return {n: digest for n in sorted(names) if (digest := fingerprint(directory / n))}


@contextmanager
def reserve(path, executable=False):
    # Windows denies a writable handle on a running image. Keep that handle open
    # to prevent a fresh launch. Allow reads but deny writes/deletes on data.
    kernel = ct.WinDLL('kernel32', use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ct.c_void_p, wt.DWORD, wt.DWORD, wt.HANDLE]
    create.restype = wt.HANDLE
    kernel.CloseHandle.argtypes = [wt.HANDLE]
    access, share = (0x40000000, 0) if executable else (0x80000000, 1)
    handle = create(str(path), access, share, None, 3, 0x00200000, None)  # OPEN_EXISTING, OPEN_REPARSE_POINT
    if handle == wt.HANDLE(-1).value:
        raise Stop('busy' if ct.get_last_error() in (5, 32, 33) else 'invalid')
    try:
        yield
    finally:
        kernel.CloseHandle(handle)


def refers_to_old(value):
    if isinstance(value, dict):
        return any(map(refers_to_old, value.values()))
    if isinstance(value, list):
        return any(map(refers_to_old, value))
    if isinstance(value, str):
        return OLD.as_posix().casefold() in value.replace('\\', '/').casefold()
    return False


def plan(names, runtimes):
    """Change only our launch paths. Keep disabled registrations and user preferences."""
    before = m.read(m.CONFIG)
    doc = m.cfg(before)
    plain = doc.unwrap()
    entry = m.get(plain, ['mcp_servers', m.LOCAL])
    origin = m.source(entry, RUNTIMES)
    receipt = None
    debug = False
    after = before
    if origin not in (None, 'custom') or names & RECORDS:
        check(origin != 'custom', 'config')
        if origin == 'legacy':
            check(not regular(m.LEGACY) or m.old_script(), 'config')
        elif origin:
            check(origin.split('-')[0] in m.RETIRED, 'config')
            folder = RUNTIMES / origin
            if regular(folder, True):
                check(origin in runtimes, 'config')
            else:
                check(names & RECORDS, 'config')
        record, _, _, debug = m.installation(before, plain, m.read(m.AGENTS), data=OLD, runtime=RUNTIMES)
        record['runtime'] = m.HERE.name
        receipt = m.encrypt(record)
        if origin:
            target = doc['mcp_servers'][m.LOCAL]
            command = m.command()
            target['command'] = command['command']
            target['args'][3] = command['args'][3]
            after = m.dump(doc, before)
            check(m.source(m.get(m.cfg(after).unwrap(), ['mcp_servers', m.LOCAL])) == m.HERE.name)
    check(not refers_to_old(doc.unwrap().get('mcp_servers', {})), 'config')
    obsolete = {p.relative_to(OLD).as_posix() for p, _, _ in m.legacy_files(debug, plain)}
    check(obsolete <= DEBUG)
    return before, after, receipt, obsolete


def validate_database(path, *, readonly=False):
    # Only the private copy is opened by SQLite. Include committed WAL frames,
    # rebuild the shared-memory index, and never checkpoint the original.
    uri = path.as_uri() + ('?mode=ro' if readonly else '?mode=rw')
    with closing(sqlite3.connect(uri, uri=True, timeout=0)) as db:
        db.execute('PRAGMA trusted_schema=OFF')
        check(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)])
        for query in ('SELECT pool,slot,until,tag FROM pauses',
                      'SELECT pool,channel,position FROM turns',
                      'SELECT pool,channel,slot,calls FROM counts'):
            db.execute(query + ' LIMIT 0')
        if not readonly:
            check(db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()[0] == 0)


def stage(sources, receipt):
    STAGE.mkdir()
    check(DB in sources or not SIDECARS.intersection(sources))
    for name in sources.keys() & (COPY | {DB, DB + '-wal', DB + '-journal'}):
        target = STAGE / name
        with (OLD / name).open('rb') as src, target.open('xb') as dst:
            shutil.copyfileobj(src, dst)
            dst.flush()
            os.fsync(dst.fileno())
        check(fingerprint(target) == sources[name])
        if name == m.SKILLSTATE.name:
            m.state(m.read(target))
        elif name in COPY:
            check(isinstance(json.loads(server.protect(m.read(target), True)), dict))
    if receipt:
        path = STAGE / m.RECEIPT.name
        with path.open('xb') as f:
            f.write(receipt)
            f.flush()
            os.fsync(f.fileno())
        check(m.read(path) == receipt and m.state(receipt)['runtime'] == m.HERE.name)
    if DB in sources:
        validate_database(STAGE / DB)
    files = inventory(STAGE, OUTPUTS)
    check({p.name for p in STAGE.iterdir()} == files.keys())
    return files


def discard():
    # A valid journal must exist before we can own this staging folder.
    if regular(STAGE, True):
        for p in STAGE.iterdir():
            check(p.name in OUTPUTS | SIDECARS and regular(p), 'conflict')
            p.unlink()
        STAGE.rmdir()


def verify(files):
    check(regular(DATA, True) and inventory(DATA, OUTPUTS) == files, 'conflict')
    check({p.name for p in DATA.iterdir()} == files.keys(), 'conflict')
    m.test()  # Offline initialize + tools/list, then read the vault through the new path.


def config_hash(raw):
    return hashlib.sha256(raw).hexdigest() if raw is not None else None


def journal(phase, **fields):
    return m.encrypt(dict(home=str(m.CODEX.resolve()), phase=phase, **fields))


def transfer(names, before, after, receipt, obsolete, runtimes):
    check(not regular(DATA, True) or not any(DATA.iterdir()), 'conflict')
    check(not regular(STAGE, True), 'conflict')
    sources = inventory(OLD, INPUTS | obsolete)
    check(sources.keys() == names | obsolete, 'conflict')
    copying = journal('copying')
    m.put(JOURNAL, None, copying)
    try:
        files = stage(sources, receipt)
        manifest = dict(sources=sources, files=files, runtimes=runtimes)
        ready = journal('ready', **manifest, before=config_hash(before), after=config_hash(after))
        m.put(JOURNAL, copying, ready)
    except Exception:
        discard()
        m.put(JOURNAL, copying, None)
        raise
    if DATA.exists():
        DATA.rmdir()  # An empty directory is the only existing target we can replace.
    STAGE.rename(DATA)
    try:
        verify(files)
        check(inventory(OLD, INPUTS | obsolete) == sources, 'conflict')
        check(m.read(m.CONFIG) == before, 'config')
        confirmed = journal('confirmed', **manifest)
        def confirm():
            check(m.read(m.CONFIG) == after and m.read(JOURNAL) == confirmed)
            check(inventory(DATA, OUTPUTS) == files)
        m.commit([(m.CONFIG, before, after), (JOURNAL, ready, confirmed)], confirm)
    except Exception:
        # Keep a prepared copy if we cannot prove it is safe to roll back.
        if (m.read(m.CONFIG) == before and m.read(JOURNAL) == ready
                and inventory(DATA, OUTPUTS) == files):
            DATA.rename(STAGE)
            discard()
            m.put(JOURNAL, ready, None)
        raise


def recover(raw):
    saved = m.state(raw)
    phase = saved['phase']
    if phase == 'confirmed':
        return True
    if phase == 'ready' and not STAGE.exists():
        check(saved['sources'].keys() <= INPUTS | DEBUG and saved['files'].keys() <= OUTPUTS)
        verify(saved['files'])
        current = config_hash(m.read(m.CONFIG))
        if current == saved['after']:
            confirmed = journal('confirmed', sources=saved['sources'], files=saved['files'], runtimes=saved['runtimes'])
            m.put(JOURNAL, raw, confirmed)
            return True
        check(current == saved['before'], 'config')
        check(regular(OLD, True) and inventory(OLD, saved['sources']) == saved['sources'], 'conflict')
        DATA.rename(STAGE)
    check(phase in ('copying', 'ready'))
    discard()
    m.put(JOURNAL, raw, None)
    return False


def runtime_manifests():
    # Never use a saved path as a deletion target. Only recognized local
    # directories can be checked, and only their original file hashes are saved.
    verified = {}
    for folder in m.known_runtimes(RUNTIMES):
        try:
            verified[folder.name] = m.verified_runtime(folder)[2]
        except m.Issue:
            continue
    return verified


def clean_runtimes(runtimes):
    for folder in list(m.unused_runtimes(True, RUNTIMES)):
        if folder.name not in runtimes:
            continue
        try:
            m.retire_runtime(folder, True, RUNTIMES, runtimes[folder.name])
        except m.Issue:
            # A user-edited or newly referenced runtime does not belong to us.
            continue


def remove_empty():
    for path in (m.OLD_FILES, RUNTIMES, OLD):
        if regular(path, True) and not any(path.iterdir()):
            path.rmdir()


def cleanup():
    raw = m.read(JOURNAL)
    saved = m.state(raw)
    sources, files = saved['sources'], saved['files']
    check(saved['phase'] == 'confirmed' and sources.keys() <= INPUTS | DEBUG and files.keys() <= OUTPUTS)
    # The new MCP can have advanced the database since we committed the new
    # config. Never copy the old database over it on a cleanup retry.
    check(regular(DATA, True) and all(regular(DATA / n) for n in files), 'conflict')
    check(all(fingerprint(DATA / n) == digest for n, digest in files.items() if n != DB), 'conflict')
    if DB in files and fingerprint(DATA / DB) != files[DB]:
        validate_database(DATA / DB, readonly=True)
    check(not refers_to_old(m.cfg(m.read(m.CONFIG)).unwrap().get('mcp_servers', {})), 'config')
    remaining = inventory(OLD, INPUTS | (sources.keys() & DEBUG))
    check(remaining.items() <= sources.items(), 'conflict')
    try:
        clean_runtimes(saved['runtimes'])
        for name, digest in remaining.items():
            check(fingerprint(OLD / name) == digest, 'conflict')
            (OLD / name).unlink()
        remove_empty()
        m.put(JOURNAL, raw, None)
    except OSError as exc:
        raise Stop('cleanup') from exc


def migrate():
    check(m.HERE.parent == m.RUNTIME and m.CODEX.is_absolute() and not str(m.CODEX).startswith('\\\\'))
    for path in (server.APP_DIR, DATA, STAGE, OLD, RUNTIMES, m.OLD_FILES):
        regular(path, True)
    if regular(JOURNAL) and recover(m.read(JOURNAL)):
        cleanup()
        return
    if not OLD.exists():
        return
    names = {name for name in INPUTS if regular(OLD / name)}
    if not names and not RUNTIMES.exists() and not regular(m.LEGACY):
        remove_empty()
        return
    with ExitStack() as stack:
        for name in names:
            stack.enter_context(reserve(OLD / name))
        runtimes = runtime_manifests()
        try:
            before, after, receipt, obsolete = plan(names, runtimes)
        except m.Issue as exc:
            raise Stop('config') from exc
        if not (names or receipt or obsolete):
            clean_runtimes(runtimes)
            remove_empty()
            return
        for name in obsolete:
            stack.enter_context(reserve(OLD / name))
        for folder in m.known_runtimes(RUNTIMES):
            exe = folder / 'python.exe'
            if regular(folder, True) and regular(exe):
                stack.enter_context(reserve(exe, executable=True))
        transfer(names, before, after, receipt, obsolete, runtimes)
    cleanup()


if __name__ == '__main__':
    try:
        migrate()
        result = 'done'
    except Stop as exc:
        result = str(exc)
    except Exception:
        result = 'invalid'
    print(json.dumps({'migration': result}))

"""Run in a fresh, isolated profile with only synthetic keys and pinned offline archives."""
from contextlib import contextmanager
from pathlib import Path
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import zipfile

import manage as m
import migration as move
import server

tests = Path(__file__).resolve().parent
home = Path(os.environ['CODEX_HOME']).parent
local = home / 'AppData' / 'Local'
app = server.APP_DIR
old = move.OLD
data = move.DATA
assert home.name.startswith('integration-') and home.parent == tests.parent / 'build' / 'tests'
assert app.parent == local == Path(os.environ['LOCALAPPDATA']) and old == local / 'TavilyCodex'
assert app != old and m.HERE.parent == app / 'runtime' and data == app / 'data'
assert m.CODEX == home / '.codex' and not m.CONFIG.exists() and not old.exists()
assert not data.exists() and not move.JOURNAL.exists()
web = app / 'EBWebView' / 'Preferences'
web.parent.mkdir()
web.write_bytes(b'keep WebView preferences')
pool = 'a' * 24
vault = m.encrypt(dict(id=pool, tokens=['tvly-simulation-key-1000', 'tvly-simulation-key-2000']))
usage = m.encrypt(dict(Items={}, Sent=[123], HoldUntil=456))
base = b'\xef\xbb\xbf# Keep this comment\nmodel = "example"\n[mcp_servers.other]\ncommand = "keep"\n'


def passed(label):
    print('PASS', label, flush=True)


def reset():
    assert web.read_bytes() == b'keep WebView preferences'
    assert not move.JOURNAL.exists() and not move.STAGE.exists()
    for folder in (old, data):
        if folder.exists():
            assert folder.resolve() == folder and folder.is_relative_to(local)
            shutil.rmtree(folder)
    for path in (m.CONFIG, m.AGENTS):
        path.unlink(missing_ok=True)
    old.mkdir()
    (old / 'pool.dpapi').write_bytes(vault)
    (old / 'manager-usage.dpapi').write_bytes(usage)


def refused(code):
    try:
        move.migrate()
    except move.Stop as exc:
        assert str(exc) == code, exc
    else:
        raise AssertionError('migration should stop: ' + code)


@contextmanager
def replace(obj, name, value):
    original = getattr(obj, name)
    setattr(obj, name, value)
    try:
        yield
    finally:
        setattr(obj, name, original)


def configure():
    previous = old / 'runtime' / m.V110
    doc = m.cfg(base)
    m.change(doc, ['mcp_servers', m.LOCAL], dict(m.command(previous), enabled=False))
    m.CONFIG.write_bytes(m.dump(doc, base))
    m.AGENTS.write_bytes(b'# local preference\n')
    record = dict(home=str(m.CODEX.resolve()), runtime=m.V110, had_config=True, had_agents=True, addition=None)
    (old / m.RECEIPT.name).write_bytes(m.encrypt(record))


def ready():
    assert not old.exists() and not move.JOURNAL.exists() and not move.STAGE.exists()
    assert server.VAULT.read_bytes() == vault and (data / 'manager-usage.dpapi').read_bytes() == usage
    assert web.read_bytes() == b'keep WebView preferences'


move.migrate()
assert not old.exists() and not data.exists() and not m.CONFIG.exists()
reset()
db = old / move.DB
health = server.Cooldowns(db, pool)
assert health.reserve('search', 2, set()) == 0
health.pause(0, 3600, 'authentication')
refused('busy')
assert not data.exists() and (old / 'pool.dpapi').read_bytes() == vault
# Model an unclean shutdown with committed changes still in the WAL.
wal = old / (move.DB + '-wal')
raw, log = db.read_bytes(), wal.read_bytes()
assert log
health.close()
db.write_bytes(raw)
wal.write_bytes(log)
keep = old / 'notes.txt'
keep.write_bytes(b'user file')
move.migrate()
assert not db.exists() and not wal.exists() and keep.read_bytes() == b'user file'
assert not m.CONFIG.exists() and not m.RECEIPT.exists()
move.migrate()
health = server.Cooldowns(data / move.DB, pool)
assert health.stats('search', 2) == {'cursor': 2, 'attempts': [1, 0]} and health.paused(0)
health.close()
assert server.VAULT.read_bytes() == vault
passed('fresh profile, busy database, WAL recovery, rotation, cooldown, unknown file and idempotent restart')

reset()
data.mkdir()
server.VAULT.write_bytes(b'unrelated new vault')
refused('conflict')
assert server.VAULT.read_bytes() == b'unrelated new vault' and (old / 'pool.dpapi').read_bytes() == vault
reset()
db.write_bytes(b'corrupt database')
try:
    move.migrate()
except sqlite3.DatabaseError:
    pass
else:
    raise AssertionError('corrupt database accepted')
assert db.read_bytes() == b'corrupt database' and not data.exists()
reset()
configure()
m.CONFIG.write_bytes(m.CONFIG.read_bytes() + b'env = { MY_VARIABLE = "keep" }\n')
before = m.CONFIG.read_bytes()
refused('config')
assert m.CONFIG.read_bytes() == before and not data.exists()
configure()
m.CONFIG.write_bytes(m.CONFIG.read_bytes() + b'\n[mcp_servers.shared]\ncommand = "' +
                     (old / 'server.py').as_posix().encode() + b'"\nenabled = false\n')
refused('config')
passed('two vaults, corrupt database, custom launch and shared service refuse destructive migration')

reset()
outside = home / 'do-not-touch'
outside.hardlink_to(old / 'pool.dpapi')
refused('invalid')
assert outside.read_bytes() == vault and not data.exists()
outside.unlink()
(old / m.SKILLSTATE.name).write_bytes(m.encrypt(dict(home=str(home / 'other-profile'))))
try:
    move.migrate()
except m.Issue:
    pass
else:
    raise AssertionError('accepted another Codex profile')
assert not data.exists() and (old / m.SKILLSTATE.name).exists()
passed('linked vault and a Skills record for a different Codex profile stay in place')

reset()
debug = b'# original local service fixture'
m.LEGACY.write_bytes(debug)
m.OLD_FILES.mkdir()
for name in ('config.toml', 'AGENTS.md'):
    (m.OLD_FILES / name).write_bytes(b'old backup')
doc = m.cfg(base)
m.change(doc, ['mcp_servers', m.LOCAL], m.command(old))
m.CONFIG.write_bytes(m.dump(doc, base))
with replace(m, 'LEGACY_HASH', hashlib.sha256(debug).hexdigest()):
    move.migrate()
ready()
assert m.main('inspect')['current'] and not m.main('uninstall')['active']
assert m.CONFIG.read_bytes().startswith(base) and not m.AGENTS.exists()
passed('original debug script and its backups are retired without restoring them')

reset()
configure()
before = m.CONFIG.read_bytes()
pref = m.AGENTS.read_bytes()
original = m.put


def fail_commit(path, a, b):
    if path == move.JOURNAL and b and m.state(b)['phase'] == 'confirmed':
        assert m.CONFIG.read_bytes() != before
        raise move.Stop('injected')
    original(path, a, b)


with replace(m, 'put', fail_commit):
    refused('injected')
assert m.CONFIG.read_bytes() == before and m.AGENTS.read_bytes() == pref
assert not data.exists() and not move.JOURNAL.exists() and (old / 'pool.dpapi').read_bytes() == vault


def failed_handshake():
    raise move.Stop('handshake')


with replace(m, 'test', failed_handshake):
    refused('handshake')
assert m.CONFIG.read_bytes() == before and not data.exists()
move.migrate()
ready()
assert m.CONFIG.read_bytes().startswith(base)
assert m.cfg(m.read(m.CONFIG)).unwrap()['mcp_servers'][m.LOCAL] == dict(m.command(), enabled=False)
assert m.AGENTS.read_bytes() == pref and m.main('inspect')['managed']
assert not m.main('uninstall')['managed']
passed('rollback on failed handshake or commit, disabled MCP and unrelated TOML retained, uninstall works')


class Interrupted(BaseException):
    pass


def shutdown(*args):
    raise Interrupted()


def interrupted():
    try:
        move.migrate()
    except Interrupted:
        assert move.JOURNAL.is_file() and (old / 'pool.dpapi').is_file()
    else:
        raise AssertionError('expected a simulated shutdown')


for module, function in ((move, 'stage'), (m, 'test'), (move, 'cleanup')):
    reset()
    configure()
    with replace(module, function, shutdown):
        interrupted()
    move.migrate()
    ready()
    assert not m.main('inspect')['active']
    move.migrate()
    ready()
passed('interrupted during copy, before switching, and after verification. Restart resumes each phase')

reset()
configure()
health = server.Cooldowns(db, pool)
assert health.reserve('map', 2, set()) == 0
health.close()
with replace(move, 'cleanup', shutdown):
    interrupted()
health = server.Cooldowns(data / move.DB, pool)
assert health.reserve('map', 2, set()) == 1
health.close()
move.migrate()
ready()
health = server.Cooldowns(data / move.DB, pool)
assert health.stats('map', 2)['attempts'] == [1, 1]
health.close()
passed('cleanup retry preserves calls already made through the new MCP')

reset()
configure()
with replace(move, 'cleanup', shutdown):
    interrupted()
(old / 'pool.dpapi').write_bytes(b'modified by a separate process')
refused('conflict')
assert server.VAULT.read_bytes() == vault and (old / 'pool.dpapi').read_bytes() != vault
(old / 'pool.dpapi').write_bytes(vault)
move.migrate()
ready()
passed('do not delete an old file changed before cleanup')

# Execute only known release payloads. Fixtures are optional, local and excluded from source packages.
archives = {
    'v110': 'A45137E4F73C205497F87D35423CECE4B7DA615AE61BD9C54CE8BA2719F0B19F',
    'v120': 'C57ACBEBE5E783AB013FCEA219F6596690D1100C8E40E799B5CE51A5B96636DE',
    'rc1': '3E8CAD058F14D28E9E8F9B6FD0D3B5D69654C6B536CEA9473C0A2DFA94E52938',
    'tauri-early': '795403C604C81597760CA6D34E7BC5157346AF551A0678CAA698F23C78F4D3F8',
    'tauri-preview': 'B7D3D870018351879BE9055CC4AC161E204572A23148DE16DC79681CADBF540B',
    'tauri-100': '5AC03A1763531A89325EEEF5B840CC07DA4A5A0D4ACA8CAF0B3658411E0244D7',
}


def extract(label):
    archive = tests / 'fixtures' / (label + '-fixture.zip')
    expected = archives[label]
    assert hashlib.sha256(archive.read_bytes()).hexdigest().upper() == expected
    folder = old / 'runtime' / expected[:20]
    with zipfile.ZipFile(archive) as z:
        z.extractall(folder)
    return folder


for label in archives:
    if not (tests / 'fixtures' / (label + '-fixture.zip')).is_file():
        continue
    reset()
    previous = extract(label)
    m.CONFIG.write_bytes(base)
    m.AGENTS.write_bytes(b'# user preference\n')
    with_skills = label == 'tauri-100'
    for action in (['offline', 'install-prefer'] if with_skills else ['install-prefer']):
        reply = subprocess.run([str(previous / 'python.exe'), '-I', '-B', 'manage.py', action],
                               cwd=previous, capture_output=True, check=True, timeout=20)
        result = json.loads(reply.stdout)
        assert 'error' not in result, result.get('error')
    assert result['current']
    pref = m.AGENTS.read_bytes()
    if with_skills:
        if (tests / 'fixtures' / 'tauri-early-fixture.zip').exists():
            extract('tauri-early')
        skills = (old / m.SKILLSTATE.name).read_bytes()
        with subprocess.Popen([str(previous / 'python.exe'), '-I', '-B', 'server.py'], cwd=previous,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                refused('busy')
                assert not data.exists() and (old / 'pool.dpapi').read_bytes() == vault
            finally:
                proc.communicate(timeout=10)
        # A process killed after removing the launcher leaves an incomplete
        # runtime that cannot be recognized by its on-disk fingerprint alone.
        def stop_during_cleanup(path, a, b):
            original(path, a, b)
            if path == previous / 'python.exe' and b is None:
                shutdown()

        with replace(m, 'put', stop_during_cleanup):
            interrupted()
        assert not (previous / 'python.exe').exists() and (previous / 'server.py').is_file()
    move.migrate()
    ready()
    info = m.main('inspect')
    assert info['current'] and info['managed'] and info['pref_owned']
    assert m.AGENTS.read_bytes() == pref and m.CONFIG.read_bytes().startswith(base)
    assert not m.BACKUP.exists() and 'orig' not in m.state(m.read(m.RECEIPT))
    if with_skills:
        assert m.read(m.SKILLSTATE) == skills and info['manual'] == 6 and info['owned']
        assert not m.main('remove-skills')['owned']
    assert not m.main('uninstall')['active'] and m.AGENTS.read_bytes() == b'# user preference\n'
    passed('actual ' + label + ' moves encrypted records, updates config, retires runtime and preserves preferences')

reset()
shutil.rmtree(old)
web.unlink()
web.parent.rmdir()

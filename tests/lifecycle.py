"""Exercise the bundled setup module in the isolated integration profile."""
import hashlib, json, os, subprocess, sys, zipfile
from pathlib import Path
import manage as m, server

home=Path(os.environ['CODEX_HOME']).parent
assert home.name.startswith('integration-') and m.ROOT.parent==home and m.CODEX==home/'.codex'
tests=Path(__file__).resolve().parent
assert tests.parent/'build'/'tests'==home.parent and m.HERE.is_relative_to(m.ROOT/'runtime')
assert not any(p.exists() for p in (m.BACKUP,m.RECEIPT,m.LEGACY,m.OLD_FILES))
def passed(name):print('PASS',name,flush=True)
def rejected(action):
    try:m.main(action)
    except m.Issue:return
    raise AssertionError('unexpected success: '+action)
def registrations():
    return m.cfg(m.read(m.CONFIG)).unwrap().get('mcp_servers',{})
def snapshot(paths):
    return {p:m.read(p) for p in paths}
def service_config(entry):
    doc=m.cfg(b'# unrelated\nmodel = "example"\n[mcp_servers.other]\ncommand = "keep"\n')
    m.change(doc,['mcp_servers',m.LOCAL],entry)
    return m.dump(doc,b'\xef\xbb\xbf')

debug=b'# inert stand-in for the original one-off setup\n'
m.LEGACY_HASH=hashlib.sha256(debug).hexdigest()
legacy=m.command(m.ROOT)
original=service_config(legacy)
history=[m.OLD_FILES/'config.toml',m.OLD_FILES/'AGENTS.md']
def seed():
    m.CONFIG.write_bytes(original)
    m.AGENTS.write_bytes(b'# user preferences\n')
    m.LEGACY.write_bytes(debug)
    m.OLD_FILES.mkdir(exist_ok=True)
    for p in history:p.write_bytes(b'old '+p.name.encode())
def seed_v110():
    seed()
    old_runtime=m.ROOT/'runtime'/m.V110
    after=service_config(m.command(old_runtime))
    addition=('\n\n'+m.PREF).encode()
    m.AGENTS.write_bytes(m.AGENTS.read_bytes()+addition)
    m.CONFIG.write_bytes(after)
    saved=dict(home=str(m.CODEX.resolve()),orig=m.b64(original),after=m.b64(after),
               paths=[['mcp_servers',m.LOCAL]],addition=m.b64(addition),had_agents=True)
    m.BACKUP.write_bytes(m.encrypt(saved))
def removed():
    assert not any(p.exists() for p in [m.BACKUP,m.LEGACY,*history])
    assert not m.RECEIPT.exists() and registrations()=={'other':{'command':'keep'}}

pool='1'*24
server.VAULT.write_bytes(m.encrypt(dict(id=pool,tokens=['tvly-simulation-test-1000','tvly-simulation-test-2000'])))
db=m.ROOT/'health.sqlite3'
usage=m.ROOT/'manager-usage.dpapi'
usage.write_bytes(m.encrypt({'count':10}))
health=server.Cooldowns(db,pool)
assert health.reserve('search',2,set())==0
health.pause(0,3600,'authentication')
health.close()
preserve=snapshot([server.VAULT,db,usage])
seed()
info=m.main('inspect')
assert info['migrate'] and not info['managed'] and not info['custom']
rejected('uninstall')
rejected('restore')
before=snapshot([m.CONFIG,m.AGENTS,m.RECEIPT,m.BACKUP,m.LEGACY,*history])
real_test=m.test
def fail():raise m.Issue('simulated failure')
m.test=fail
try:rejected('install-prefer')
finally:m.test=real_test
assert snapshot(before)==before
passed('preflight failure keeps every original file intact')
# Inject a failure at the last cleanup step after both old backups were removed.
put=m.put
def fail_cleanup(path,old,new):
    if path==m.LEGACY and new is None:
        assert registrations()[m.LOCAL]==m.command() and m.RECEIPT.is_file()
        assert not any(p.exists() for p in history)
        fail()
    put(path,old,new)
m.put=fail_cleanup
try:rejected('install-prefer')
finally:m.put=put
assert snapshot(before)==before and snapshot(preserve)==preserve
passed('failure after config and backup changes rolls back script, config, preferences and backups')
keep=m.OLD_FILES/'keep.txt'
keep.write_bytes(b'unrelated')
result=m.main('install-prefer')
assert result['managed'] and result['current'] and not result['migrate']
assert not any(p.exists() for p in [m.LEGACY,m.BACKUP,*history]) and keep.read_bytes()==b'unrelated'
keep.unlink()
record=m.state(m.RECEIPT.read_bytes())
assert 'orig' not in record and 'after' not in record and 'example' not in str(record)
m.AGENTS.write_bytes(m.AGENTS.read_bytes()+b'\n# user addition\n')
assert not m.main('uninstall')['active']
removed()
assert m.AGENTS.read_bytes()==b'# user preferences\n\n# user addition\n'
assert m.CONFIG.read_bytes().startswith(b'\xef\xbb\xbf# unrelated')
assert snapshot(preserve)==preserve
passed('one-way migration, known files only, unrelated preferences and user data preserved')

seed_v110()
assert m.main('inspect')['managed'] and m.main('inspect')['migrate']
before=snapshot(before)
m.put=fail_cleanup
try:rejected('install')
finally:m.put=put
assert snapshot(before)==before
assert m.main('install')['current']
assert not m.BACKUP.exists() and not m.LEGACY.exists() and not m.OLD_FILES.exists()
assert m.RECEIPT.is_file() and 'orig' not in m.state(m.RECEIPT.read_bytes())
m.CONFIG.write_bytes(m.CONFIG.read_bytes()+b'\n[projects.test]\ntrust_level="trusted"\n')
assert not m.main('uninstall')['active']
removed()
assert b'projects.test' in m.CONFIG.read_bytes()
assert m.AGENTS.read_bytes()==b'# user preferences\n'
passed('v1.1 snapshot upgrade rolls back on failure and discards old launcher on success')
seed_v110()
info=m.main('uninstall')
removed()
assert not info['active'] and not info['managed'] and not info['migrate']
assert snapshot(preserve)==preserve
passed('direct v1.1 uninstall never restores the old service even when config matches snapshot exactly')

seed()
m.LEGACY.write_bytes(b'# edited by user')
assert m.main('inspect')['custom']
rejected('install')
assert m.LEGACY.read_bytes()==b'# edited by user' and m.CONFIG.read_bytes()==original
seed()
m.main('install-prefer')
good=m.CONFIG.read_bytes()
for entry in (dict(m.command(),command='another.exe'),dict(m.command(),env={'USER_RULE':'keep'}),
              dict(m.command(),args=['-c','exit()',m.command()['args'][-1]]),
              m.command(m.ROOT/'runtime'/('F'*20))):
    changed=service_config(entry)
    m.CONFIG.write_bytes(changed)
    rejected('install')
    rejected('uninstall')
    assert m.CONFIG.read_bytes()==changed and m.RECEIPT.exists()
m.CONFIG.write_bytes(good)
edits=m.AGENTS.read_bytes().replace(b'tavily_local',b'my_local')
m.AGENTS.write_bytes(edits)
m.main('uninstall')
removed()
assert m.AGENTS.read_bytes()==edits and snapshot(preserve)==preserve
health=server.Cooldowns(db,pool)
assert health.stats('search',2)=={'cursor':2,'attempts':[1,0]} and health.paused(0)
health.close()
passed('custom launchers, edited scripts and edited preferences protected, cursor and cooldown intact')

seed()
shared=m.cfg(original)
m.change(shared,['mcp_servers','other'],dict(legacy,enabled=False))
m.CONFIG.write_bytes(m.dump(shared,original))
assert m.main('install')['current']
assert not m.main('uninstall')['active']
assert m.LEGACY.read_bytes()==debug and registrations()=={'other':dict(legacy,enabled=False)}
seed()
assert m.main('install')['current']
disabled=service_config(dict(m.command(),enabled=False))
m.CONFIG.write_bytes(disabled)
assert m.main('inspect')['managed'] and not m.main('inspect')['active']
m.main('uninstall')
removed()
passed('preserve scripts referenced by another entry, support uninstall when disabled')

# Optional original release for a cross-version exercise. No user data or network.
archive=tests/'fixtures'/'v110-fixture.zip'
if archive.exists():
    assert hashlib.sha256(archive.read_bytes()).hexdigest().upper()=='A45137E4F73C205497F87D35423CECE4B7DA615AE61BD9C54CE8BA2719F0B19F'
    previous=m.ROOT/'runtime'/m.V110
    assert not previous.exists()
    with zipfile.ZipFile(archive) as z:z.extractall(previous)
    seed()
    reply=subprocess.run([str(previous/'python.exe'),'-I','-B','manage.py','install-prefer'],
                         cwd=previous,capture_output=True,check=True,timeout=20)
    assert json.loads(reply.stdout)['current'] and m.BACKUP.exists()
    assert m.main('inspect')['migrate'] and not m.main('inspect')['stale']
    with (previous/'python.exe').open('rb') as locked:
        result=m.main('install')
        assert result['current'] and result['stale'] and previous.is_dir()
    extra=previous/'keep.txt'
    extra.write_bytes(b'local')
    rejected('clean-runtime')
    assert extra.read_bytes()==b'local'
    extra.unlink()
    extra.mkdir()
    rejected('clean-runtime')
    assert extra.is_dir()
    extra.rmdir()
    assert not m.main('clean-runtime')['stale'] and not previous.exists()
    m.main('uninstall')
    removed()
    passed('actual v1.1.0 upgrade, locked cache retry, modified cache protection and verified retirement')

# A numbering reset must not break an existing managed installation.
for label,expected in (
    ('v120','C57ACBEBE5E783AB013FCEA219F6596690D1100C8E40E799B5CE51A5B96636DE'),
    ('rc1','3E8CAD058F14D28E9E8F9B6FD0D3B5D69654C6B536CEA9473C0A2DFA94E52938'),
    ('tauri-preview','B7D3D870018351879BE9055CC4AC161E204572A23148DE16DC79681CADBF540B'),
):
    archive=tests/'fixtures'/(label+'-fixture.zip')
    if not archive.exists():continue
    digest=hashlib.sha256(archive.read_bytes()).hexdigest().upper()
    assert digest==expected
    previous=m.ROOT/'runtime'/digest[:20]
    assert not previous.exists()
    with zipfile.ZipFile(archive) as z:z.extractall(previous)
    reply=subprocess.run([str(previous/'python.exe'),'-I','-B','manage.py','install-prefer'],
                         cwd=previous,capture_output=True,check=True,timeout=20)
    assert json.loads(reply.stdout)['current'] and m.RECEIPT.is_file()
    pref=m.AGENTS.read_bytes()
    current=m.main('inspect')
    assert current['managed'] and not current['current'] and not current['custom']
    assert not current['stale']
    updated=m.main('install')
    assert updated['current'] and updated['stale'] and registrations()[m.LOCAL]==m.command()
    assert m.AGENTS.read_bytes()==pref and snapshot(preserve)==preserve
    assert previous.is_dir()
    before=m.CONFIG.read_bytes()
    m.CONFIG.write_bytes(before+('\n[projects.other]\nextra="'+digest[:20]+'"\n').encode())
    assert not m.main('clean-runtime')['stale'] and previous.exists()
    m.CONFIG.write_bytes(before)
    custom=previous/'added.txt'
    custom.write_text('custom')
    rejected('clean-runtime')
    assert custom.is_file() and (previous/'python.exe').exists()
    custom.unlink()
    assert not m.main('clean-runtime')['stale'] and not previous.exists()
    m.main('uninstall')
    removed()
    assert snapshot(preserve)==preserve
    passed(label+' keeps keys, counters and preferences. Clean only an unreferenced, unchanged bundle')
m.CONFIG.unlink()
m.AGENTS.unlink()
server.VAULT.unlink()

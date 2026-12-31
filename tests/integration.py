"""Test the embedded service against an isolated Codex profile and fake keys."""
import hashlib, json, os, subprocess, sys, tomllib, tempfile, shutil, threading, queue, time, zipfile
from pathlib import Path
tests=Path(__file__).resolve().parent
build=tests.parent/'build'/'tests'
if build.resolve()!=build:
    raise RuntimeError('The integration folder must be inside the project.')
build.mkdir(parents=True,exist_ok=True)
profile=tempfile.TemporaryDirectory(prefix='integration-',suffix=' 中文',dir=build)
home=Path(profile.name)
codex=home/'.codex'
local=home/'AppData'/'Local'
identifier=json.loads((tests.parent/'src-tauri/tauri.conf.json').read_text(encoding='utf-8'))['identifier']
root=local/identifier
previous=local/'TavilyCodex'
config=codex/'config.toml'
prefs=codex/'AGENTS.md'
env={k:v for k,v in os.environ.items() if k.upper() in
     {'SYSTEMROOT','WINDIR','PATH','TMP','TEMP','COMSPEC','PROGRAMFILES','PROGRAMFILES(X86)','PATHEXT','SYSTEMDRIVE','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'}}
env.update(USERPROFILE=str(home),HOME=str(home),CODEX_HOME=str(codex),LOCALAPPDATA=str(home/'AppData'/'Local'),APPDATA=str(home/'AppData'/'Roaming'),TMP=str(home),TEMP=str(home))
for key in ('CODEX_HOME','LOCALAPPDATA','APPDATA'):Path(env[key]).mkdir(parents=True,exist_ok=True)
plugin='app-69f271663a288191ac98f46bed7cb032'
market=plugin+'@openai-curated-remote'
def unpack():
    global runtime
    payload=home/'payload.zip'
    subprocess.run([sys.executable,'-B',str(tests.parent/'mcp/pack.py'),str(payload)],check=True,cwd=home,env=env)
    stamp=hashlib.sha256(payload.read_bytes()).hexdigest()[:20].upper()
    runtime=root/'runtime'/stamp
    with zipfile.ZipFile(payload) as bundle:
        for member in bundle.namelist():
            assert (runtime/member).resolve().is_relative_to(runtime)
        bundle.extractall(runtime)

def call(action,fail=False):
    # Never ask the actual CLI to uninstall anything. Migration is tested against a fixture.
    if action.endswith('-switch'):raise AssertionError('use fixture for uninstall')
    result=subprocess.run([str(runtime/'python.exe'),'-I','-B','manage.py',action],env=env,cwd=runtime,capture_output=True,timeout=75,check=True)
    reply=json.loads(result.stdout)
    if fail:
        assert 'error' in reply,action
        return
    if 'error' in reply:raise RuntimeError(action+' '+reply['error'])
    return reply
def passed(name):print('PASS',name,flush=True)
def cfg():return tomllib.loads(config.read_text(encoding='utf-8-sig'))
def app_inventory(expected=5):
    binary=shutil.which('codex.exe')
    if not binary:raise AssertionError('Codex CLI missing')
    proc=subprocess.Popen([binary,'app-server','--listen','stdio://'],cwd=home,env=env,
         stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
    messages=queue.Queue()
    def receive():
        for line in proc.stdout:
            try:messages.put(json.loads(line))
            except Exception:pass
    reader=threading.Thread(target=receive,daemon=True)
    reader.start()
    def send(id,method,params):
        obj={'jsonrpc':'2.0','method':method,'params':params}
        if id is not None:obj['id']=id
        proc.stdin.write(json.dumps(obj).encode()+b'\n');proc.stdin.flush()
    def wait(i):
        end=time.monotonic()+40
        while time.monotonic()<end:
            try:m=messages.get(timeout=1)
            except queue.Empty:
                if proc.poll() is not None:raise RuntimeError('app server exited')
                continue
            if m.get('id')==i:
                if 'error' in m:raise RuntimeError('app-server error '+str(m['error']['code']))
                return m['result']
        raise TimeoutError('no response for '+str(i))
    try:
        send(1,'initialize',{'clientInfo':{'name':'tavily_check','version':'test'},'capabilities':{'experimentalApi':True}})
        wait(1);send(None,'initialized',{})
        send(2,'skills/list',{'cwds':[str(home)],'forceReload':True})
        skills=[t['name'] for item in wait(2)['data'] for t in item['skills'] if t.get('enabled',True) and 'tavily' in t['name']]
        assert len(skills)==6,('count',len(skills))
        send(3,'mcpServerStatus/list',{'detail':'toolsAndAuthOnly'})
        tools={k for item in wait(3)['data'] if item.get('name')=='tavily_local' for k in item.get('tools',{})}
        assert len(tools)==expected,len(tools)
        passed(f'Codex app-server sees 6 skills and {expected} local tools in isolated profile')
    finally:
        proc.stdin.close()
        try:proc.wait(timeout=6)
        except subprocess.TimeoutExpired:proc.terminate();proc.wait(6)
        reader.join(timeout=2)
        if not reader.is_alive():proc.stdout.close()
def test():
    unpack()
    version=json.loads((tests.parent/'package.json').read_text(encoding='utf-8'))['version']
    assert (runtime/'VERSION').read_text(encoding='ascii')==version
    assert (runtime/'codex-tavily-pool-LICENSE.txt').read_bytes()==(tests.parent/'LICENSE').read_bytes()
    assert (runtime/'THIRD-PARTY-NOTICES.txt').read_bytes()==(tests.parent/'THIRD-PARTY-NOTICES.txt').read_bytes()
    assert not call('test')['active']
    passed('versioned runtime handshake without keys or Codex configuration')
    if '--smoke' in sys.argv:return
    subprocess.run([str(runtime/'python.exe'),'-I','-B',str(tests/'relocation.py')],
                   env=env,cwd=home,check=True,timeout=150)
    if '--relocation' in sys.argv:return
    online='--download' in sys.argv
    a=call('github' if online else 'offline')
    assert a['manual']==6 and a['owned'] and not config.exists()
    licenses=list((codex/'skills').glob('tavily-*/LICENSE'))
    assert len(licenses)==6 and all(p.read_text(encoding='utf-8').strip() for p in licenses)
    if not online:assert all(p.read_bytes()==(runtime/'Tavily-Skills-LICENSE.txt').read_bytes() for p in licenses)
    passed(('GitHub download' if online else 'offline archive')+' and install six verified skills without plugin')
    if online:
        assert not call('check')['target']
        passed('GitHub main matches downloaded revision and installed files')
    assert call('install-prefer')['current'] and prefs.exists()
    assert 'plugins' not in cfg() and 'apps' not in cfg()
    first=config.read_bytes()
    assert call('install-prefer')['active'] and config.read_bytes()==first
    passed('no-key onboarding, idempotent install and optional preference')
    assert call('inspect')['pref_owned']
    assert not call('preference-off')['prefer'] and not prefs.exists()
    prefs.write_bytes(b'manual tavily_local preference')
    call('preference-off',fail=True)
    call('preference-on',fail=True)
    assert prefs.read_bytes()==b'manual tavily_local preference'
    prefs.unlink()
    assert call('preference-on')['pref_owned']
    managed=prefs.read_bytes()
    prefs.write_bytes(managed.replace(b'tavily_local',b'manual_setting'))
    call('preference-off',fail=True)
    assert b'manual_setting' in prefs.read_bytes()
    prefs.write_bytes(managed)
    passed('toggle only the exact managed preference, keep custom and edited instructions')
    if '--codex' in sys.argv:app_inventory()
    call('restore',fail=True)
    assert config.read_bytes()==first
    result=call('uninstall')
    assert not result['active'] and not result['managed'] and result['owned'] and result['manual']==6
    assert not config.exists() and not prefs.exists()
    if '--codex' in sys.argv:app_inventory(0)
    assert not call('remove-skills')['owned']
    assert not any(p.exists() for p in licenses)
    passed('uninstall removes only local registration and managed preference, skills stay independent')
    python=next((root/'runtime').glob('*/python.exe'))
    subprocess.run([str(python),'-I','-B',str(tests/'lifecycle.py')],env=env,cwd=home,check=True,timeout=75)
    subprocess.run([str(python),'-I','-B',str(tests/'fixture.py')],env=env,cwd=home,check=True,timeout=40)
    cache=codex/'plugins/cache/openai-curated-remote'/plugin/'2.3.0'
    (cache/'.codex-plugin').mkdir(parents=True)
    (cache/'.codex-plugin/plugin.json').write_text(json.dumps({'name':plugin}),encoding='utf-8')
    for d in (python.parent/'skills').iterdir():
        p=cache/'skills/core'/d.name/'SKILL.md';p.parent.mkdir(parents=True);p.write_bytes((d/'SKILL.md').read_bytes())
    old=('# unrelated settings\nmodel = "demo"\n[plugins."'+market+'"]\nenabled = true # keep comment\n'
         '[mcp_servers.tavily_local]\ncommand = "python"\nargs = ["-I", "-B", "-u", '+json.dumps((previous/'server.py').as_posix())+']\n'
         '[mcp_servers.other]\ncommand = "other"\n').encode()
    config.write_bytes(old);prefs.write_bytes(b'keep this line\n')
    assert call('inspect')['market']
    call('offline',fail=True)
    assert config.read_bytes()==old
    assert call('install-prefer')['muted'] and cfg()['mcp_servers']['other']['command']=='other'
    assert not cfg()['plugins'][market]['mcp_servers']['tavily']['enabled']
    result=call('uninstall')
    assert not result['active'] and result['market'] and result['muted']
    assert 'tavily_local' not in cfg()['mcp_servers'] and prefs.read_bytes()==b'keep this line\n'
    assert '# keep comment' in config.read_text(encoding='utf-8')
    passed('legacy service never reappears, no remote service is enabled by uninstall')
    call('install')
    config.write_bytes(config.read_bytes()+b'\n[projects.demo]\ntrust_level = "untrusted"\n')
    call('uninstall')
    assert cfg()['projects']['demo']['trust_level']=='untrusted'
    assert cfg()['plugins'][market]['enabled'] and cfg()['mcp_servers']=={'other':{'command':'other'}}
    passed('unrelated changes survive uninstall')
    config.write_bytes(b'[mcp_servers.tavily_local]\ncommand="custom"\n')
    call('install',fail=True)
    call('uninstall',fail=True)
    assert cfg()['mcp_servers']['tavily_local']['command']=='custom'
    config.write_bytes(b'[mcp_servers.other]\nurl="https://mcp.tavily.com/mcp/"\n')
    call('install',fail=True)
    config.write_bytes(b'[broken\n')
    call('install',fail=True)
    assert config.read_bytes()==b'[broken\n'
    passed('protect edited skills, unknown local service, duplicate remote and malformed config')
if __name__=='__main__':
    try:test()
    finally:
        # Windows can release the last app-server directory handle a little
        # later than its stdio process. Never delete outside this fresh profile.
        cutoff=time.monotonic()+75
        while True:
            try:
                profile.cleanup()
                break
            except PermissionError as error:
                if error.winerror not in (5,32) or time.monotonic()>=cutoff:raise
                time.sleep(0.75)

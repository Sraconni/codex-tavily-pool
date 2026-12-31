"""Exercise the migration code without ever uninstalling an actual plugin."""
import io,json,sys,threading,queue,os,hashlib
from pathlib import Path
import manage as m, market, github, server

home=Path(os.environ['CODEX_HOME']).parent
assert home.name.startswith('integration-') and m.ROOT==server.APP_DIR/'data' and server.APP_DIR.parent==Path(os.environ['LOCALAPPDATA']) and m.CODEX==home/'.codex'
assert m.CONFIG.parent.parent==home and m.CACHE.is_relative_to(home)
requests=[]
def fake_remove(exe):
    assert exe=='test-only'
    assert len(list(m.SKILLS.glob('tavily-*/SKILL.md')))==6
    requests.append('one')
    return status
market.request_remove=fake_remove
def preflight(path):
    assert path==m.CODEX
    market.plan_cache(path)
    return 'test-only'
market.preflight=preflight

def rejected(do):
    try:do()
    except m.Issue:return
    raise AssertionError('unexpected success')
def passed(name):print('PASS',name,flush=True)

def test_public_download():
    import ssl, urllib.error
    url='https://api.github.com/repos/tavily-ai/skills/commits/main'
    original=github.urllib.request.build_opener
    class Fake:
        def __init__(self,failures):
            self.failures=iter(failures)
            self.calls=0
        def open(self,request,timeout):
            self.calls+=1
            assert request.get_method()=='GET' and request.full_url==url
            fail=next(self.failures,None)
            if fail:raise fail
            return io.BytesIO(b'ok')
    try:
        github.urllib.request.build_opener=lambda *a:opener
        opener=Fake([urllib.error.URLError(TimeoutError())])
        assert github.fetch(url,2)==b'ok' and opener.calls==2
        for failure in (urllib.error.URLError(ssl.SSLCertVerificationError()),
                        urllib.error.HTTPError(url,429,'limited',{},None)):
            opener=Fake([failure])
            rejected(lambda:github.fetch(url,2))
            assert opener.calls==1
        opener=Fake([])
        rejected(lambda:github.fetch(url,1))
        assert opener.calls==1
    finally:
        github.urllib.request.build_opener=original
test_public_download()
passed('retry a transient download once, not certificate, size, or API limits')

cfg=(f'[plugins."{m.PLUGIN}".mcp_servers.tavily]\nenabled = false\n'
    f'[apps."{m.APP}"]\ndefault_tools_enabled = false\nomit_tools_from = ["direct", "deferred", "code_mode"]\n'
    '[plugins."other@example"]\nenabled = true\n[apps."other"]\nenabled = true\n'
    '[mcp_servers.other]\ncommand = "other"\n')
m.CONFIG.write_text(cfg,encoding='utf-8')
cache=m.CACHE/'2.3.0'
(cache/'.codex-plugin').mkdir(parents=True)
(cache/'.codex-plugin/plugin.json').write_text(json.dumps({'name':market.NAME}))
marker=m.CACHE/'.codex-remote-plugin-install.json'
marker.write_text(json.dumps({'remote_plugin_id':market.REMOTE}))
other=m.CACHE.parent/'unrelated'/'keep.md';other.parent.mkdir()
other.write_text('keep')
for name,content in m.skill_payload().items():
    f=cache/'skills/core'/name;f.parent.mkdir(exist_ok=True,parents=True);f.write_bytes(content)
before=m.CONFIG.read_bytes()
status='failed'
rejected(lambda:m.main('offline-switch'))
assert m.CONFIG.read_bytes()==before and marker.exists() and not m.SKILLSTATE.exists()
assert not any(m.SKILLS.glob('*/SKILL.md'))
passed('refused uninstall rolls back the new files and protects original plugin')
assert m.main('install')['current']
status='removed'
reply=m.main('offline-switch')
assert reply['owned'] and not reply['market'] and not m.CACHE.exists() and other.read_text()=='keep'
assert m.main('uninstall')['owned']
final=m.CONFIG.read_text(encoding='utf-8')
assert m.ID not in final and 'other@example' in final and 'mcp_servers.other' in final
assert requests==['one','one']
passed('simulated official removal, uninstall cannot revive stale marketplace rules')
example=m.SKILLS/'tavily-search/SKILL.md'
real=example.read_bytes();example.write_bytes(b'local edits')
rejected(lambda:m.main('remove-skills'))
assert example.read_bytes()==b'local edits'
example.write_bytes(real)
new='1'*40
payload=m.skill_payload()
payload['tavily-search/SKILL.md']+=b'\nUpdated test file.\n'
github.latest=lambda:new
github.snapshot=lambda sha,base:('2.5.1',payload)
assert m.main('check')['target']==new
assert m.main('update-'+new)['release']=='2.5.1'
assert example.read_bytes()==payload['tavily-search/SKILL.md']
assert not m.main('remove-skills')['owned']
passed('protect manual edits, discover and install a different GitHub commit, then remove')
# Exercise the live stdio loop with an in-memory transport and two encrypted vault revisions.
class Transport:
    def __call__(self,token,endpoint,body,timeout):
        return 200,{'results':[{'slot':token[-1]}]},0
server.Transport=Transport
inputq,outputq=queue.Queue(),queue.Queue()
class In:
    def __iter__(self):return iter(inputq.get,None)
class Out:
    def write(self,data):outputq.put(json.loads(data))
    def flush(self):pass
oldin,oldout=sys.stdin,sys.stdout
sys.stdin=type('I',(),{'buffer':In()})()
sys.stdout=type('O',(),{'buffer':Out()})()
runner=threading.Thread(target=server.serve,daemon=True);runner.start()
def request(i):
    inputq.put(json.dumps({'jsonrpc':'2.0','id':i,'method':'tools/call','params':{'name':'tavily_search','arguments':{'query':'simulation'}}}).encode())
    return outputq.get(timeout=7)['result']
try:
    assert request(1)['isError']
    for n in (2,3):
        vault={'id':str(n)*24,'tokens':['tvly-local-simulation-only-'+str(n)]}
        server.VAULT.write_bytes(server.protect(json.dumps(vault).encode()))
        assert request(n)['structuredContent']['results'][0]['slot']==str(n)
    server.VAULT.write_bytes(server.protect(json.dumps({'id':'a'*24,'tokens':[]}).encode()))
    assert request(4)['isError']
finally:
    inputq.put(None);runner.join(3)
    sys.stdin,sys.stdout=oldin,oldout
passed('running MCP picks up added, replaced and disabled keys with no restart or real API traffic')

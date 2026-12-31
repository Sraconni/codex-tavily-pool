"""Per-user Codex setup. Only explicit GitHub actions use the network."""
import base64, hashlib, json, os, re, subprocess, sys, tempfile, tomllib
from pathlib import Path
from urllib.parse import urlparse
import tomlkit
import server, market, github
from market import Issue

HERE=Path(__file__).resolve().parent
ROOT=server.ROOT
RUNTIME=server.APP_DIR/'runtime'
PREVIOUS=server.APP_DIR.parent/'TavilyCodex'
CODEX=Path(os.environ.get('CODEX_HOME') or (Path.home()/'.codex'))
CONFIG=CODEX/'config.toml'
AGENTS=CODEX/'AGENTS.md'
BACKUP=ROOT/'mcp-switch.dpapi'  # v1.1.0 only. Never replay the saved configuration.
RECEIPT=ROOT/'mcp-install.dpapi'
LEGACY=PREVIOUS/'server.py'
OLD_FILES=PREVIOUS/'before-switch'
LEGACY_HASH='e38634939ac435b6e3f93b2387fe113950fca189fc74c34fe87a3b07532ed46a'
V110='A45137E4F73C205497F8'
# SHA-256 of sorted (relative UTF-8 path, NUL, binary SHA-256). Only these
# verified prior builds can be proposed for cleanup.
RETIRED={
    V110:                   (21566557,'80733be53f4c783bf5581d4bf2bc02e4261bc22ec99086601368a705b8a1a81e'),
    'C57ACBEBE5E783AB013F':(21573881,'dd2426ede5c39b86a57c5e08e21d9cdcff4776f9f3a7f440e8a1c0abf6a9b690'),
    '3E8CAD058F14D28E9E8F':(21573998,'f2c8d220e590f93a0be02024d1139c79a215bafa0ce13425d8c3e6e50c09a3fb'),
    'B7D3D870018351879BE9':(21577377,'dc46df6299f12da9015b66a65316e82649909e7d0c8c7e182886280bcfed89f2'),
    '795403C604C81597760C':(21578541,'a35aefc26e4c72e4d42ba2f3f5ad49e7d412f23b898dc0288b7fc2f7e63d6c43'),
    '5AC03A1763531A89325E':(21577749,'2bd4aaf1e1a3f4084e754c41175914cd0e9236a74236a88c2c01d136c07f7e2a'),
    '51833F82D34D8D596B9B':(21591819,'a4f320dfbcb47356348aa728f43d277252f0243bb464854495b4bce0087f40bf'),  # 1.0.0
}
SKILLS=CODEX/'skills'
MARKET='openai-curated-remote'
ID='69f271663a288191ac98f46bed7cb032'
PLUGIN='app-'+ID+'@'+MARKET
APP='asdk_app_'+ID
CACHE=CODEX/'plugins'/'cache'/MARKET/('app-'+ID)
LOCAL='tavily_local'
EXPECTED={'tavily_'+x for x in ('search','extract','map','crawl','research')}
NAMES={'tavily-'+x for x in ('search','sdk','entity','list','monitor','research')}
PREF=("<!-- tavily-key-manager begin -->\n"
      "## Tavily 联网搜索偏好\n"
      "- 用户指定工具时遵循用户要求。其他联网查询优先用本机 MCP 服务 \x60tavily_local\x60 和相关 Skills。\n"
      "- 若工具不存在、连接失败或返回 TAVILY_UNAVAILABLE，且用户未限定仅用 Tavily，请改用 Codex 内置搜索。不要重发已提交的研究任务。\n"
      "<!-- tavily-key-manager end -->\n")


def need(test,msg):
    if not test:raise Issue(msg)

def read(p):
    if p.parent==OLD_FILES:
        need(not OLD_FILES.is_symlink() and not OLD_FILES.is_junction(),'旧备份目录已改为链接，已停止。')
    need(not p.is_symlink() and not p.is_junction(),'目标是链接，请先确认实际文件位置。')
    try:
        with p.open('rb') as f:data=f.read(8388609)
    except FileNotFoundError:return None
    need(len(data)<=8388608,'目标文件异常大，已停止操作。')
    return data

def put(p,old,new):
    if old==new:return
    need(read(p)==old,'文件已被其他程序修改，请重新打开 MCP 管理。')
    if new is None:
        p.unlink()
        return
    p.parent.mkdir(parents=True,exist_ok=True)
    fd,name=tempfile.mkstemp(prefix='.tavily-',dir=p.parent)
    tmp=Path(name)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(new);f.flush();os.fsync(f.fileno())
        need(read(p)==old,'文件已变更，请刷新后再试。')
        if old is None:os.rename(tmp,p)
        else:os.replace(tmp,p)
    finally:tmp.unlink(missing_ok=True)

def cfg(data):
    try:
        text=(data or b'').decode('utf-8-sig')
        plain=tomllib.loads(text)
        doc=tomlkit.parse(text)
        need(doc.unwrap()==plain,'配置文件有不兼容的字段，未写入。')
        return doc
    except Exception as error:raise Issue('无法安全解析 config.toml，请先检查 TOML 语法。') from error

def dump(doc,old):
    new=tomlkit.dumps(doc).encode('utf-8')
    if (old or b'').startswith(b'\xef\xbb\xbf'):new=b'\xef\xbb\xbf'+new
    need(cfg(new).unwrap()==doc.unwrap(),'保存前校验失败，未修改配置。')
    return new

def get(tree,path):
    for name in path:
        if name not in tree:return None
        tree=tree[name]
    return tree

def change(tree,path,value,base=None):
    if len(path)==1:
        if value is None:tree.pop(path[0],None)
        else:tree[path[0]]=value
        return
    name=path[0]
    if name not in tree:
        if value is None:return
        tree[name]=tomlkit.table()
    prior=base.get(name) if base is not None else None
    change(tree[name],path[1:],value,prior)
    if base is not None and not tree[name] and prior is None:del tree[name]

def market_files():
    versions=[]
    if CACHE.is_dir():
        for p in CACHE.iterdir():
            try:
                manifest=json.loads((p/'.codex-plugin/plugin.json').read_bytes())
                count=len({x.parent.name for x in (p/'skills').glob('*/*/SKILL.md')}&NAMES)
                if manifest.get('name')=='app-'+ID and count:
                    versions.append((tuple(int(n) for n in p.name.split('.')),p.name,count))
            except (ValueError,TypeError,OSError):continue
    return max(versions,default=((),' ',0))[1:]

def command(directory=HERE):
    return {'command':(directory/'python.exe').as_posix(),'args':['-I','-B','-u',(directory/'server.py').as_posix()],
            'enabled':True,'startup_timeout_sec':20,'tool_timeout_sec':310}

def source(entry,runtime=RUNTIME):
    """Recognize the two launchers, including an explicitly disabled registration."""
    if entry is None:return None
    if not isinstance(entry,dict) or set(entry)-command().keys():return 'custom'
    args=entry.get('args')
    exe=entry.get('command')
    if (not isinstance(exe,str) or not isinstance(args,list) or len(args)!=4
        or args[:3]!=['-I','-B','-u'] or not isinstance(args[3],str)
        or not isinstance(entry.get('enabled',True),bool)
        or entry.get('startup_timeout_sec',20)!=20 or entry.get('tool_timeout_sec',310)!=310):
        return 'custom'
    path=Path(args[3])
    if path==LEGACY and Path(exe).name.lower() in ('python.exe','python'):
        return 'legacy'
    folder=path.parent
    if (folder.parent==runtime and path.name=='server.py' and Path(exe)==folder/'python.exe'
        and re.fullmatch(r'[0-9A-F]{20}(?:-[1-5])?',folder.name)):
        return folder.name
    return 'custom'

def old_script():
    if LEGACY.is_symlink() or not LEGACY.is_file() or LEGACY.stat().st_size>8388608:return None
    data=read(LEGACY)
    if data and hashlib.sha256(data).hexdigest()==LEGACY_HASH:return data
    return None

def shared_script(doc):
    for name,entry in doc.get('mcp_servers',{}).items():
        if name==LOCAL:continue
        for value in [entry.get('command'),*entry.get('args',[])]:
            if isinstance(value,str) and Path(value)==LEGACY:return True
    return False

def inspect(doc=None):
    if doc is None:doc=cfg(read(CONFIG)).unwrap()
    version,found=market_files()
    pl=doc.get('plugins',{}).get(PLUGIN,{})
    remote=pl.get('mcp_servers',{}).get('tavily',{}).get('enabled') is not False
    installed=bool(found or (CACHE/'.codex-remote-plugin-install.json').exists() or pl.get('enabled') is True)
    app=doc.get('apps',{}).get(APP,{})
    muted=app.get('enabled') is False or (app.get('default_tools_enabled') is False and
        set(app.get('omit_tools_from',[]))>={'direct','deferred','code_mode'})
    present=sorted(n for n in NAMES if any((d/n/'SKILL.md').is_file()
                   for d in (SKILLS,Path.home()/'.agents'/'skills')))
    local=doc.get('mcp_servers',{}).get(LOCAL)
    origin=source(local)
    active=isinstance(local,dict) and local.get('enabled',True)
    current=active and local==command()
    legacy=origin=='legacy'
    script=old_script()
    owned=RECEIPT.is_file() or BACKUP.is_file()
    custom=(origin=='custom' or (legacy and (LEGACY.is_symlink() or (LEGACY.exists() and not script))) or
            (not owned and origin not in (None,'legacy',HERE.name) and origin.split('-')[0]!=V110))
    managed=not custom and not legacy and (owned or origin is not None)
    conflicts=[]
    for name,entry in doc.get('mcp_servers',{}).items():
        if name==LOCAL or entry.get('enabled') is False:continue
        if ('tavily' in name.lower() or urlparse(entry.get('url','')).hostname=='mcp.tavily.com'
            or any('tavily-mcp' in str(a).lower() for a in entry.get('args',[]))):conflicts.append(name)
    return dict(version=version.strip(),found=found,market=installed or CACHE.exists() or bool(pl) or bool(app),
                manual=len(present),present=present,installed=installed,
                active=active,current=current,custom=custom,managed=managed,
                migrate=not custom and (legacy or BACKUP.is_file() or (origin or '').split('-')[0]==V110
                                        or (script is not None and not shared_script(doc))),
                muted=muted and not remote,conflicts=len(conflicts),
                prefer=b'tavily_local' in (read(AGENTS) or b''),configured=CONFIG.exists(),
                codex=str(CODEX),web=doc.get('web_search')!='disabled')

def test():
    # A handshake and tools/list do not consume credits or touch the cursor.
    batch=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25','capabilities':{},'clientInfo':{'name':'manager','version':server.VERSION}}},
           {'jsonrpc':'2.0','method':'notifications/initialized'},
           {'jsonrpc':'2.0','id':2,'method':'tools/list'}]
    p=subprocess.run([str(HERE/'python.exe'),*command()['args']],cwd=HERE,input=b''.join(
        json.dumps(o).encode()+b'\n' for o in batch),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
        timeout=12,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    try:
        replies={x['id']:x['result'] for x in map(json.loads,p.stdout.splitlines())}
        ok=(not p.returncode and replies[1]['serverInfo']['name']=='tavily-local'
            and replies[1]['serverInfo']['version']==server.VERSION
            and {t['name'] for t in replies[2]['tools']}==EXPECTED)
    except Exception:ok=False
    need(ok,'本机服务握手失败，未启用该版本。')
    if not server.VAULT.exists():return 0
    try:
        vault=json.loads(server.protect(server.VAULT.read_bytes(),True))
        if not isinstance(vault.get('tokens'),list):raise ValueError()
    except Exception:raise Issue('服务无法读取启用的密钥，请先添加或启用密钥。')
    need(all(isinstance(k,str) and re.fullmatch(r'tvly-[A-Za-z0-9_.-]{16,200}',k)
             for k in vault['tokens']),'密钥库中的格式异常，未启用。')
    return len(vault['tokens'])

def skill_payload():
    result=github.skill_licenses((HERE/'Tavily-Skills-LICENSE.txt').read_bytes())
    for f in (HERE/'skills').rglob('*.md'):
        name=f.relative_to(HERE/'skills').as_posix()
        need(name.split('/')[0] in NAMES,'内置技能包异常。')
        result[name]=f.read_bytes()
    need({n+'/SKILL.md' for n in NAMES}<=result.keys(),'技能包不完整。')
    return result

def safe_skill(name):
    need(name in github.LICENSE_PATHS or
         (re.fullmatch(r'tavily-[a-z]+/(references/)?[A-Za-z0-9-]+\.md',name)
          and name.split('/')[0] in NAMES),'技能文件位置不正确。')
    p=SKILLS/name
    need(p.resolve().is_relative_to(SKILLS.resolve()) and not SKILLS.is_symlink() and not SKILLS.is_junction(),
         '发现技能目录链接，请手动确认。')
    return p

def b64(data):
    return None if data is None else base64.b64encode(data).decode('ascii')

def un64(data):
    return None if data is None else base64.b64decode(data,validate=True)

def commit(changes,verify=None):
    done=[]
    try:
        for p,a,b in changes:
            if a==b:continue
            put(p,a,b)
            done.append((p,b,a))
        if verify:verify()
    except Exception:
        failed=False
        for p,a,b in reversed(done):
            try:put(p,a,b)
            except Exception:failed=True
        if failed:raise Issue('回滚时遇到外部修改或文件占用，请检查配置后重试。')
        raise

SKILLSTATE=ROOT/'github-skills.dpapi'
def encrypt(value):return server.protect(json.dumps(value,ensure_ascii=False).encode())

def state(raw):
    try:obj=json.loads(server.protect(raw,True))
    except Exception:raise Issue('无法读取加密记录，请使用原 Windows 账户。')
    need(obj.get('home')==str(CODEX.resolve()),'记录属于另一处 Codex 配置，请使用原 CODEX_HOME。')
    return obj

def clean_config(raw):
    if raw is None:return None
    doc=cfg(raw)
    changed=False
    for section,name in [('plugins',PLUGIN),('apps',APP)]:
        if name in doc.get(section,{}):
            del doc[section][name]
            if not doc[section]:del doc[section]
            changed=True
    rules=doc.get('skills',{}).get('config',[])
    for i in range(len(rules)-1,-1,-1):
        rule=rules[i]
        path=Path(rule.get('path',''))
        if (rule.get('name') in {'app-'+ID+':'+n for n in NAMES} or
            (path.is_absolute() and path.is_relative_to(CACHE) and path.name=='SKILL.md')):
            del rules[i];changed=True
    if changed and not rules and 'config' in doc.get('skills',{}):
        del doc['skills']['config']
        if not doc['skills']:del doc['skills']
    return dump(doc,raw) if changed else raw

def cleanup_plan():
    orig=read(CONFIG)
    changes=[(CONFIG,orig,clean_config(orig))]
    old=read(BACKUP)
    if old:
        record=state(old)
        record['paths']=[p for p in record['paths'] if p[:2] not in (['plugins',PLUGIN],['apps',APP])]
        for key in ('orig','after'):
            record[key]=b64(clean_config(un64(record[key])))
        changes.append((BACKUP,old,encrypt(record)))
    return changes

def finish():
    raw=read(SKILLSTATE)
    saved=state(raw)
    need(saved.get('cleanup'),'没有待清理的迁移。')
    market.finish_cache(CODEX)
    saved['cleanup']=False
    commit([*cleanup_plan(),(SKILLSTATE,raw,encrypt(saved))])
    return '已迁移到 GitHub，市场版插件及专属缓存和设置已清理。请重启 Codex。'

def enable_skills(download,allow_market,revision=None):
    info=inspect()
    need(not info['market'] or allow_market,'检测到市场插件，需明确确认卸载后再迁移。')
    old=read(SKILLSTATE)
    tracked=state(old) if old else {}
    need(not tracked.get('cleanup'),'请先完成市场版清理。')
    need(not revision or old,'没有可更新的 GitHub Skills。')
    if not old:
        need(info['manual']==0 and all(not any(p.is_file() for p in (SKILLS/n).rglob('*')) for n in NAMES),'已有手工安装的 Tavily Skills，未覆盖。')
    if download:
        commit_id=revision or github.latest()
        version,data=github.snapshot(commit_id,skill_payload())
    else:
        need(not old,'已安装 GitHub 版本，请使用检查更新。')
        commit_id,version,data=github.PIN,github.VERSION,skill_payload()
    known=tracked.get('files',{})
    changes=[]
    for name in sorted(set(known)|set(data)):
        p=safe_skill(name)
        prev=read(p)
        need(prev is None or (name in known and hashlib.sha256(prev).hexdigest()==known[name]),
             '有手工修改的技能文件，本次未覆盖。')
        changes.append((p,prev,data.get(name)))
    record=dict(home=str(CODEX.resolve()),commit=commit_id,version=version,
                files={k:hashlib.sha256(v).hexdigest() for k,v in data.items()})
    latest=encrypt(record)
    changes.append((SKILLSTATE,old,latest))
    cli=None
    if info['market']:
        cleanup_plan()  # validate parsing and recovery records before any irreversible call
        if info['installed']:cli=market.preflight(CODEX)
    commit(changes)
    if not all(read(p)==new for p,_,new in changes):
        raise Issue('技能文件被其他程序修改，未执行市场版卸载。')
    if info['market']:
        status=market.request_remove(cli) if cli else 'removed'
        if status!='removed':
            if status=='failed':
                commit([(p,b,a) for p,a,b in reversed(changes)])
                raise Issue('Codex 未确认卸载。已撤销本次 Skills 安装，请检查登录和团队权限。')
            raise Issue('Codex 卸载响应超时或无法核对。已保留 GitHub Skills，未强删缓存。请刷新后确认插件状态。')
        record['cleanup']=True
        put(SKILLSTATE,latest,encrypt(record))
        try:return finish()
        except Exception:raise Issue('GitHub Skills 已安装。请关闭其他 Codex 窗口后刷新，点击「完成清理」。')
    return '已安装 6 个官方 Skills（'+version+'）。请重新打开 Codex 以加载。'

def remove_skills():
    snapshot=read(SKILLSTATE)
    need(snapshot,'未发现管理器安装的 Skills。')
    saved=state(snapshot)
    need(not saved.get('cleanup'),'请先完成迁移清理。')
    changes=[]
    for name,digest in saved['files'].items():
        p=safe_skill(name)
        data=read(p)
        if data is None:continue
        need(hashlib.sha256(data).hexdigest()==digest,'部分 Skills 被手动修改，未移除任何文件。')
        changes.append((p,data,None))
    commit([*changes,(SKILLSTATE,snapshot,None)])
    for name in NAMES:
        for d in (SKILLS/name/'references',SKILLS/name):
            try:d.rmdir()
            except OSError:pass
    return '已移除本工具安装的 Skills。请重新打开 Codex。'

def installation(now,doc,agent,*,data=ROOT,runtime=RUNTIME):
    """Convert v1.1 metadata in memory. Never use the old server as an uninstall target."""
    snapshot=read(data/BACKUP.name)
    raw=read(data/RECEIPT.name)
    entry=get(doc,['mcp_servers',LOCAL])
    origin=source(entry,runtime)
    legacy=origin=='legacy'
    need(not (snapshot is not None and raw is not None),'发现两份安装记录，请检查是否同时使用了其他版本的管理器。')
    if snapshot is not None:
        saved=state(snapshot)
        original=un64(saved['orig'])
        previous=cfg(original).unwrap()
        legacy|=source(get(previous,['mcp_servers',LOCAL]),runtime)=='legacy'
        expected=source(get(cfg(un64(saved['after'])).unwrap(),['mcp_servers',LOCAL]),runtime)
        need(expected not in (None,'custom','legacy'),'旧安装记录未指向管理器内置服务，已停止。')
        record=dict(home=str(CODEX.resolve()),runtime=expected,had_config=original is not None,
                    had_agents=saved['had_agents'],addition=saved.get('addition'))
    elif raw is not None:
        record=state(raw)
    else:
        record=dict(home=str(CODEX.resolve()),runtime=origin,had_config=now is not None,
                    had_agents=agent is not None,addition=None)
    need(origin is None or origin==record['runtime'],'本地 MCP 启动项与安装记录不符，未覆盖。')
    need(un64(record['addition']) in (None,PREF.encode(),('\n\n'+PREF).encode()),
         '偏好记录无法核对，未修改配置。')
    return record,raw,snapshot,legacy

def legacy_files(legacy,doc):
    # Only the original debug service used this location and this pair of backups.
    data=old_script()
    if shared_script(doc) or (data is None and (not legacy or LEGACY.exists() or LEGACY.is_symlink())):return []
    changes=[]
    if OLD_FILES.exists() or OLD_FILES.is_symlink() or OLD_FILES.is_junction():
        need(OLD_FILES.is_dir() and not OLD_FILES.is_symlink() and not OLD_FILES.is_junction()
             and OLD_FILES.resolve()==PREVIOUS.resolve()/'before-switch'
             and not CODEX.resolve().is_relative_to(OLD_FILES.resolve()),
             '旧备份目录指向其他位置，已停止迁移。')
        for name in ('config.toml','AGENTS.md'):
            path=OLD_FILES/name
            old=read(path)
            if old is not None:changes.append((path,old,None))
    if data is not None:changes.append((LEGACY,data,None))
    return changes

def apply_mcp(changes,legacy,doc):
    # Setup and cleanup are one transaction. Keep rollback bytes only in this process.
    obsolete=legacy_files(legacy,doc)
    changes=changes+obsolete
    def verify():
        for path,_,after in changes:
            need(read(path)==after,'配置变更未能通过复核，请刷新后再试。')
    commit(changes,verify)
    if obsolete:
        try:OLD_FILES.rmdir()  # Never recursively delete unrecognized files.
        except OSError:pass

def known_runtimes(runtime,explicit=True):
    for base in (RETIRED if explicit else (V110,)):
        for suffix in ('','-1','-2','-3','-4','-5'):
            path=runtime/(base+suffix)
            if path!=HERE and path.is_dir():yield path

def unused_runtimes(explicit=True,runtime=RUNTIME):
    # Preserve references from every Codex setting, including disabled services.
    config=json.dumps(cfg(read(CONFIG)).unwrap(),default=str).upper()
    for path in known_runtimes(runtime,explicit):
        if path.name not in config:yield path

def verified_runtime(path,previous=None):
    limit,expected=RETIRED[path.name.split('-')[0]]
    files={}
    dirs=[path]
    total=0
    for folder in dirs:
        need(not folder.is_symlink() and not folder.is_junction() and folder.resolve()==folder,
             '旧缓存目录包含链接，已保留。')
        for item in folder.iterdir():
            need(not item.is_symlink() and not item.is_junction(),'旧缓存含链接，已保留。')
            if item.is_dir():
                dirs.append(item)
                need(len(dirs)<80,'旧缓存含未知目录，已保留。')
            else:
                total+=item.stat().st_size
                need(total<=limit and len(files)<128,'旧缓存含额外文件，已保留。')
                files[item.relative_to(path).as_posix()]=read(item)
    # After an interrupted cleanup, fill in only the hashes of missing files.
    # Existing bytes always take precedence and the full pinned digest must match.
    hashes=(previous or {}) | {name:hashlib.sha256(data).hexdigest() for name,data in files.items()}
    digest=hashlib.sha256()
    for name,checksum in sorted(hashes.items()):
        digest.update(name.encode()+b'\0'+bytes.fromhex(checksum))
    need(digest.hexdigest()==expected,'旧缓存与发布版不一致，已保留。')
    parents={p for name in hashes for p in (path/name).parents}
    need(all(folder in parents for folder in dirs),'旧缓存中含有额外的目录，已保留。')
    return files,dirs,hashes

def retire_runtime(path,explicit,runtime,previous=None):
    files,dirs,_=verified_runtime(path,previous)
    need(path in unused_runtimes(explicit,runtime),'旧运行环境已被使用，请刷新状态。')
    # Try the executable first. A running Codex process may still have it open.
    commit([(path/k,files[k],None) for k in sorted(files,key=lambda k:k!='python.exe')])
    for folder in reversed(dirs):folder.rmdir()

def retire_runtimes(explicit=False,runtime=RUNTIME):
    for path in unused_runtimes(explicit,runtime):
        retire_runtime(path,explicit,runtime)

def install(prefer):
    now=read(CONFIG)
    doc=cfg(now)
    plain=doc.unwrap()
    info=inspect(plain)
    need(not info['custom'],'tavily_local 名称被自定义服务占用，未覆盖。')
    need(info['conflicts']==0,'检测到其他 Tavily MCP 配置，请先停用重复服务。')
    agent=read(AGENTS)
    record,raw,snapshot,legacy=installation(now,plain,agent)
    test()  # No configuration or service files have changed yet.
    change(doc,['mcp_servers',LOCAL],command())
    if info['found'] or get(doc,['plugins',PLUGIN]) is not None or get(doc,['apps',APP]) is not None:
        change(doc,['plugins',PLUGIN,'mcp_servers','tavily','enabled'],False)
        change(doc,['apps',APP,'default_tools_enabled'],False)
        change(doc,['apps',APP,'omit_tools_from'],['direct','deferred','code_mode'])
    after=dump(doc,now)
    pref=agent
    if prefer and b'tavily_local' not in (agent or b'') and b'<!-- tavily-key-manager begin -->' not in (agent or b''):
        addition=(('\n\n' if agent else '')+PREF).encode('utf-8')
        record.update(addition=b64(addition),had_agents=agent is not None)
        pref=(agent or b'')+addition
    record['runtime']=HERE.name
    encrypted=raw if raw is not None and state(raw)==record else encrypt(record)
    apply_mcp([(RECEIPT,raw,encrypted),(AGENTS,agent,pref),(CONFIG,now,after),(BACKUP,snapshot,None)],legacy,plain)
    if info['migrate']:return '本地 MCP 迁移完成，密钥库、轮询和统计已保留。请重启 Codex。'
    if now==after and raw==encrypted and pref==agent:return '服务和配置已通过检查，无需重复安装。'
    return '本地 MCP 已配置，5 个工具通过握手。请完全退出并重新打开 Codex。'

def uninstall():
    now=read(CONFIG)
    doc=cfg(now)
    plain=doc.unwrap()
    need(inspect(plain)['managed'],'没有可卸载的托管 MCP，未修改自定义或调试版服务。')
    agent=read(AGENTS)
    record,raw,snapshot,legacy=installation(now,plain,agent)
    # Never restore the v1.1.0 snapshot, including its remote tool settings.
    if LOCAL in doc.get('mcp_servers',{}):
        servers=doc['mcp_servers']
        del servers[LOCAL]
        if not servers and isinstance(servers,tomlkit.items.Table) and servers.is_super_table():del doc['mcp_servers']
        after=dump(doc,now)
        if not record['had_config'] and not after.strip():after=None
    else:after=now
    pref=agent
    addition=un64(record['addition'])
    notice=''
    if addition and agent:
        for block in (addition,addition.replace(b'\n',b'\r\n')):
            if agent.count(block)==1:
                pref=agent.replace(block,b'',1)
                if not pref and not record['had_agents']:pref=None
                break
        else:
            if b'<!-- tavily-key-manager begin -->' in agent:notice='已保留手动编辑的搜索偏好。'
    apply_mcp([(CONFIG,now,after),(AGENTS,agent,pref),(BACKUP,snapshot,None),(RECEIPT,raw,None)],legacy,plain)
    return '本地 MCP 已卸载。'+notice+'请完全退出并重新打开 Codex。'

def preference_block(record,agent):
    addition=un64(record.get('addition'))
    if addition not in (PREF.encode(),('\n\n'+PREF).encode()):return None
    for block in (addition,addition.replace(b'\n',b'\r\n')):
        if (agent or b'').count(block)==1:return block
    return None

def preference(enabled):
    """Only edit a block written by this manager, never a user's own instructions."""
    info=inspect()
    need(info['current'] and RECEIPT.is_file(),'请先安装或更新本地 MCP。')
    agent=read(AGENTS)
    raw=read(RECEIPT)
    record=state(raw)
    need(record.get('runtime')==HERE.name,'本地服务与安装记录不符，请先检查配置。')
    if enabled:
        need(not info['prefer'] and not record.get('addition')
             and b'<!-- tavily-key-manager begin -->' not in (agent or b''),
             '搜索偏好已存在或由用户维护，未覆盖。')
        addition=(('\n\n' if agent else '')+PREF).encode()
        record.update(addition=b64(addition),had_agents=agent is not None)
        updated=(agent or b'')+addition
    else:
        block=preference_block(record,agent)
        need(block,'搜索偏好已被手动修改或由用户维护，未删除。')
        updated=agent.replace(block,b'',1)
        if not updated and not record['had_agents']:updated=None
        record['addition']=None
    commit([(AGENTS,agent,updated),(RECEIPT,raw,encrypt(record))])
    return '已更新搜索偏好，请在新会话中使用。'

def main(action):
    need(CODEX.is_absolute() and not str(CODEX).startswith('\\\\'),'请使用本地绝对路径作为 CODEX_HOME。')
    notice=available=target=''
    if SKILLSTATE.exists() and action in ('install','install-prefer','uninstall'):state(read(SKILLSTATE))
    if action in ('github','offline','github-switch','offline-switch'):
        notice=enable_skills(action.startswith('github'),action.endswith('-switch'))
    elif action=='finish':notice=finish()
    elif action=='check':
        old=state(read(SKILLSTATE))
        sha=github.latest()
        if sha==old['commit']:
            # Older installations tracked only Markdown. Offer repair, never edit on inspection.
            if (not github.LICENSE_PATHS<=old['files'].keys() or
                any(data is None or hashlib.sha256(data).hexdigest()!=expected
                    for name,expected in old['files'].items() for data in [read(safe_skill(name))])):
                target=sha;available=old['version'];notice='发现缺失或修改的 Skills，可修复缺失文件。手工修改不会被覆盖。'
            else:notice='当前 6 个 Skills 与 GitHub 主分支一致。'
        else:
            available,_=github.snapshot(sha,skill_payload())
            target=sha;notice='GitHub 有新提交 '+sha[:8]+'。请确认版本后更新。'
    elif re.fullmatch('update-[a-f0-9]{40}',action):notice=enable_skills(True,False,action[7:])
    elif action=='remove-skills':notice=remove_skills()
    elif action in ('install','install-prefer'):notice=install(action=='install-prefer')
    elif action=='uninstall':notice=uninstall()
    elif action in ('preference-on','preference-off'):notice=preference(action=='preference-on')
    elif action=='clean-runtime':
        try:retire_runtimes(explicit=True)
        except OSError:raise Issue('旧缓存仍在使用，请完全退出 Codex 后再清理。')
        notice='已清理未使用的旧版运行环境。'
    elif action=='test':
        count=test()
        notice='内置服务握手成功，工具 5/5。'+('可读取 '+str(count)+' 把启用密钥。' if count else '尚无启用的密钥。')
    elif action!='inspect':raise Issue('未知操作。')
    if action in ('install','install-prefer','uninstall'):
        try:retire_runtimes()
        except OSError:notice+='旧缓存暂时保留，请退出 Codex 后清理。'
        except Issue as e:notice+=str(e)
    owned=SKILLSTATE.exists()
    saved=state(read(SKILLSTATE)) if owned else {}
    receipt=state(read(RECEIPT)) if RECEIPT.exists() else {}
    editable=bool(receipt and receipt.get('runtime')==HERE.name
                  and preference_block(receipt,read(AGENTS)))
    return dict(inspect(),message=notice,owned=owned,stale=any(unused_runtimes()),cleanup=bool(saved.get('cleanup')),
                release=saved.get('version',''),available=available,target=target,
                pref_owned=editable,bundled=github.VERSION)

if __name__=='__main__':
    try:result=main(sys.argv[1])
    except Issue as e:result={'error':str(e)}
    except PermissionError:result={'error':'没有配置目录读写权限，请检查当前 Windows 账户。'}
    except subprocess.TimeoutExpired:result={'error':'本地服务未及时响应，配置未切换。'}
    except Exception:result={'error':'操作失败，请检查配置语法、可用空间和文件权限。'}
    print(json.dumps(result,ensure_ascii=True))

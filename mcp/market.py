"""Compatibility only. This module is never used to install a marketplace plugin."""
import json, os, re, shutil, subprocess
from pathlib import Path

ID='69f271663a288191ac98f46bed7cb032'
NAME='app-'+ID
MARKET='openai-curated-remote'
PLUGIN=NAME+'@'+MARKET
REMOTE='plugin_asdk_app_'+ID
APP='asdk_app_'+ID
class Issue(Exception):pass

def check(condition,reason):
    if not condition:raise Issue(reason)

def selected(codex):
    return codex/'plugins'/'cache'/MARKET/NAME

def root_check(codex):
    p=codex
    for item in ('plugins','cache',MARKET,NAME):
        p=p/item
        check(not p.is_symlink() and not p.is_junction(),'Tavily 插件目录包含链接，已停止迁移。')
    check(p.resolve()==codex.resolve()/'plugins'/'cache'/MARKET/NAME,'插件路径不匹配，已停止迁移。')
    return p

def plan_cache(codex):
    directory=root_check(codex)
    if not directory.exists():return []
    files=[];folders=[]
    for p in directory.rglob('*'):
        check(not p.is_symlink() and not p.is_junction() and p.resolve().is_relative_to(directory.resolve()),
              '插件目录中有链接，无法安全清理。')
        key=p.relative_to(directory).as_posix()
        if key=='.codex-remote-plugin-install.json':
            check(json.loads(p.read_bytes()).get('remote_plugin_id')==REMOTE,'Tavily 插件安装标识不符。')
        else:
            ver,_,child=key.partition('/')
            check(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?',ver),'缓存含有未识别的目录，已保留。')
            check(child in ('','LICENSE','README.md','.app.json','.mcp.json','.codex-plugin','.codex-plugin/plugin.json',
                             'assets','skills') or child.startswith(('skills/','assets/')),
                  'Tavily 缓存中有未知文件，已停止清理。')
            if child=='.codex-plugin/plugin.json':
                check(json.loads(p.read_bytes()).get('name')==NAME,'插件缓存的所有者不符。')
        (folders if p.is_dir() else files).append(p)
    return files+sorted(folders,key=lambda p:len(p.parts),reverse=True)+[directory]

def preflight(codex):
    plan_cache(codex)
    exe=shutil.which('codex.exe')
    if not exe:
        parent=Path(os.environ.get('LOCALAPPDATA',''))/'OpenAI/Codex/bin'
        if parent.is_absolute():
            paths=sorted(parent.glob('*/codex.exe'),key=lambda f:f.stat().st_mtime,reverse=True)
            if paths:exe=str(paths[0])
    check(exe and Path(exe).is_absolute() and Path(exe).is_file(),'迁移旧插件需要 Codex CLI。请检查 Codex 安装。')
    return str(Path(exe).resolve())

def request_remove(exe):
    try:
        p=subprocess.run([exe,'plugin','remove',PLUGIN,'--json'],stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=210,
                         creationflags=subprocess.CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        return 'unknown'
    except OSError:return 'failed'
    if p.returncode:return 'failed'
    try:reply=json.loads(p.stdout)
    except ValueError:return 'unknown'
    if (reply.get('name')==NAME and reply.get('marketplaceName')==MARKET and
        reply.get('pluginId') in (PLUGIN,REMOTE)):return 'removed'
    return 'unknown'

def finish_cache(codex):
    for p in plan_cache(codex):
        if p.is_dir():p.rmdir()
        else:p.unlink()
    check(not selected(codex).exists(),'插件缓存被占用，请退出其他 Codex 窗口后重试。')

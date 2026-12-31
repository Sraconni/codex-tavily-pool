"""Local Tavily MCP stdio server. Authentication never travels in a tool argument."""
import ctypes as ct
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import re
import sqlite3
import ssl
import sys
import time
import threading
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

HERE = Path(__file__).resolve().parent
# The installed server runs independently of the source checkout.
_version_file = HERE / 'VERSION'
VERSION = (_version_file.read_text(encoding='ascii').strip() if _version_file.is_file()
           else json.loads((HERE.parent / 'package.json').read_text(encoding='utf-8'))['version'])
# The verified runtime and persistent data are siblings. Never write to the
# WebView profile, or fall back to an older vault when the new one is empty.
APP_DIR = HERE.parent.parent if HERE.parent.name == 'runtime' else HERE
ROOT = APP_DIR / 'data'
VAULT = ROOT / 'pool.dpapi'
API = 'https://api.tavily.com'
MAX_BYTES = 16 * 1024 * 1024
FALLBACK = ('TAVILY_UNAVAILABLE: Use the built-in Codex web search for this request now. '
            'Do not retry another Tavily connector or install the CLI. '
            'If the user explicitly required Tavily only, report unavailability instead.')

def compact(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False)

class Blob(ct.Structure):
    _fields_=[('size',wt.DWORD),('data',ct.c_void_p)]

def protect(payload, decrypt=False):
    """Windows DPAPI current user only, no interactive UI."""
    crypto = ct.WinDLL('crypt32.dll', use_last_error=True)
    kernel = ct.WinDLL('kernel32.dll', use_last_error=True)
    free = kernel.LocalFree
    free.argtypes = [ct.c_void_p]
    free.restype = ct.c_void_p
    call = crypto.CryptUnprotectData if decrypt else crypto.CryptProtectData
    call.argtypes=[ct.POINTER(Blob), ct.c_void_p, ct.c_void_p, ct.c_void_p, ct.c_void_p, wt.DWORD, ct.POINTER(Blob)]
    call.restype = wt.BOOL
    buf = ct.create_string_buffer(payload)
    inp = Blob(len(payload),ct.addressof(buf))
    out = Blob()
    try:
        if not call(ct.byref(inp),None,None,None,None,1,ct.byref(out)):
            raise OSError('Windows cannot open the local credential store')
        return ct.string_at(out.data,out.size)
    finally:
        ct.memset(buf,0,len(payload))
        if out.data:
            ct.memset(out.data,0,out.size)
            free(out.data)

def load_vault():
    obj=json.loads(protect(VAULT.read_bytes(),True))
    if not obj.get('tokens') or not re.fullmatch('[a-f0-9]{24}',obj.get('id','')):
        raise ValueError('Invalid key store')
    return obj

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

class Transport:
    def __init__(self):
        self.context=ssl.create_default_context()

    def __call__(self,token,endpoint,body,timeout=25):
        deadline=time.monotonic()+timeout
        for attempt in range(2):
            code,reply,wait=self.single_request(token,endpoint,body,deadline-time.monotonic())
            if endpoint!='/search' or code not in (502,503,504,599) or attempt:
                return code,reply,wait
            if code==599 and reply.get('kind') not in ('ConnectionResetError','SSLEOFError','gaierror','ConnectionRefusedError','RemoteDisconnected','ConnectionAbortedError'):
                return code,reply,wait
            if wait>4 or deadline-time.monotonic()<max(wait,1)+3: return code,reply,wait
            time.sleep(max(wait,1))

    def single_request(self,token,endpoint,body,timeout):
        if endpoint not in ('/search','/extract','/crawl','/map','/research','/usage') and not re.fullmatch(r'/research/[A-Za-z0-9_-]{1,180}',endpoint):
            raise ValueError('Unsupported endpoint')
        headers={'Authorization':'Bearer '+token,'Accept':'application/json','Content-Type':'application/json','User-Agent':'codex-tavily-pool/'+VERSION}
        req=urllib.request.Request(API+endpoint,data=None if body is None else compact(body).encode('utf-8'),headers=headers)
        opener=urllib.request.build_opener(NoRedirect(),urllib.request.HTTPSHandler(context=self.context))
        try:
            with opener.open(req,timeout=max(1,min(timeout,55))) as resp:
                data=resp.read(MAX_BYTES+1)
                if len(data)>MAX_BYTES:
                    return 598,{},0
                return resp.status,json.loads(data),0
        except urllib.error.HTTPError as exc:
            code=exc.code
            try:
                retry=exc.headers.get('Retry-After') or ('60' if code==429 else '1')
                try: wait=max(1,int(retry))
                except (TypeError,ValueError):
                    try: wait=max(1,int(parsedate_to_datetime(retry).timestamp()-time.time()+1))
                    except Exception: wait=60
            finally: exc.close()
            # Ignore upstream error bodies. They can contain arbitrary text.
            return code,{},wait
        except Exception as exc:
            kind=type(getattr(exc,'reason',None) or exc).__name__
            return 599,{'kind':kind},0

class Cooldowns:
    """No URLs, account metadata, queries, credential values or response bodies are persisted."""
    def __init__(self,path,namespace,clock=time.time):
        self.clock=clock
        self.namespace=namespace
        self.lock=threading.RLock()
        self.db=sqlite3.connect(path,timeout=12,check_same_thread=False)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA synchronous=NORMAL')
        with self.db:
            self.db.execute('CREATE TABLE IF NOT EXISTS pauses (pool TEXT, slot INTEGER, until REAL, tag TEXT, PRIMARY KEY(pool,slot))')
            self.db.execute('CREATE TABLE IF NOT EXISTS turns (pool TEXT, channel TEXT, position INTEGER, PRIMARY KEY(pool,channel))')
            self.db.execute('CREATE TABLE IF NOT EXISTS counts (pool TEXT, channel TEXT, slot INTEGER, calls INTEGER, PRIMARY KEY(pool,channel,slot))')
            self.db.execute('DELETE FROM pauses WHERE until<=?',(clock(),))

    def paused(self,slot):
        with self.lock:
            row=self.db.execute('SELECT until FROM pauses WHERE pool=? AND slot=?',(self.namespace,slot)).fetchone()
        return bool(row and row[0]>self.clock())

    def pause(self,slot,duration,tag):
        with self.lock,self.db:
            self.db.execute('INSERT INTO pauses VALUES(?,?,?,?) ON CONFLICT(pool,slot) DO UPDATE SET until=max(until,excluded.until),tag=excluded.tag',
                            (self.namespace,slot,self.clock()+duration,tag))

    def reserve(self,channel,slots,attempted):
        # Serialize only the cursor claim across threads and Codex sessions, never HTTP.
        with self.lock,self.db:
            self.db.execute('BEGIN IMMEDIATE')
            pool=self.namespace
            skip={row[0] for row in self.db.execute('SELECT slot FROM pauses WHERE pool=? AND until>?',(pool,self.clock()))}
            if -1 in skip: raise Unavailable('Service is cooling down')
            row=self.db.execute('SELECT position FROM turns WHERE pool=? AND channel=?',(pool,channel)).fetchone()
            start=row[0] if row else 0
            for offset in range(slots):
                slot=(start+offset)%slots
                if slot in attempted or slot in skip: continue
                self.db.execute('INSERT OR REPLACE INTO turns VALUES (?,?,?)',(pool,channel,(slot+1)%slots))
                self.db.execute('INSERT INTO counts VALUES (?,?,?,1) ON CONFLICT(pool,channel,slot) DO UPDATE SET calls=calls+1',
                                (pool,channel,slot))
                return slot
            raise Unavailable('All eligible keys unavailable')

    def stats(self,channel,n):
        with self.lock:
            row=self.db.execute('SELECT position FROM turns WHERE pool=? AND channel=?',(self.namespace,channel)).fetchone()
            counts=dict(self.db.execute('SELECT slot,calls FROM counts WHERE pool=? AND channel=?',(self.namespace,channel)))
            return {'cursor':(row[0] if row else 0)+1,'attempts':[counts.get(i,0) for i in range(n)]}

    def close(self):
        self.db.close()

class Unavailable(Exception):
    pass

class BadInput(Exception):
    pass

class Cancelled(Exception):
    pass

class Router:
    def __init__(self,keys,pauses,request):
        self.keys=keys
        self.pauses=pauses
        self.request=request
        self.transition=threading.Lock()

    def key_exhausted(self,idx,remaining_time):
        # 432 is ambiguous. Require evidence of a key-level cap with plan headroom.
        if self.pauses.paused(idx): return True
        status,usage,_=self.request(self.keys[idx],'/usage',None,min(10,remaining_time))
        if status!=200 or not isinstance(usage,dict): return False
        key=usage.get('key') or {}
        acct=usage.get('account') or {}
        u,k=key.get('usage'),key.get('limit')
        a,b=acct.get('plan_usage'),acct.get('plan_limit')
        if not all(type(x) in (float,int) and x>=0 for x in (u,k,a,b)): return False
        return u>=k and a<b

    def run(self,method,params,cancel):
        deadline=time.monotonic()+(260 if method=='research' else 100)
        attempted=set()
        while len(attempted)<len(self.keys):
            if cancel.is_set(): raise Cancelled()
            remaining=deadline-time.monotonic()
            if remaining<2: raise Unavailable('Request deadline')
            idx=self.pauses.reserve(method,len(self.keys),attempted)
            attempted.add(idx)
            token=self.keys[idx]
            status,data,retry=self.request(token,'/'+method,params,min(50,remaining))
            if cancel.is_set(): raise Cancelled()
            if 200<=status<300:
                if not isinstance(data,dict): raise Unavailable('Unexpected response')
                if method=='research':
                    return self.poll_research(token,data,cancel,deadline)
                if 'results' not in data: raise Unavailable('No results field')
                return data
            if status==401:
                self.pauses.pause(idx,3600,'authentication')
                continue
            if status==432:
                with self.transition:
                    if self.pauses.paused(-1): raise Unavailable('Spending limit')
                    if self.key_exhausted(idx,max(1,deadline-time.monotonic())):
                        self.pauses.pause(idx,3600,'individual limit')
                        continue
                    self.pauses.pause(-1,900,'plan or unconfirmed limit')
                raise Unavailable('Plan or unconfirmed quota limit')
            if status==433:
                self.pauses.pause(-1,900,'paygo cap')
                raise Unavailable('Pay-as-you-go limit')
            if status==429:
                self.pauses.pause(-1,retry or 60,'rate limit')
                raise Unavailable('Rate limited')
            if status in (400,422):
                raise BadInput('The service rejected these arguments. Check the schema before correcting them.')
            if status==434:
                raise Unavailable('The requested cache freshness cannot currently be met')
            if status==403:
                raise Unavailable('Access denied')
            if status>=500:
                self.pauses.pause(-1,20,'service unavailable')
            kind=data.get('kind','') if status==599 and isinstance(data,dict) else ''
            raise Unavailable('Service or network unavailable (%d %s)'%(status,kind))
        raise Unavailable('All eligible keys unavailable')

    def poll_research(self,token,data,cancel,deadline):
        if data.get('status')=='completed' or ('content' in data and not data.get('request_id')):
            return data
        ident=data.get('request_id')
        if not isinstance(ident,str) or not re.fullmatch('[A-Za-z0-9_-]{1,180}',ident):
            raise Unavailable('Missing research id')
        # Never resubmit a job once accepted. Poll only on the originating key.
        delay=3
        while data.get('status') not in ('completed','failed'):
            remaining=deadline-time.monotonic()
            if remaining<delay+1:
                raise Unavailable('Research still pending. Do not resubmit. Request id '+ident)
            if cancel.wait(delay): raise Cancelled()
            status,data,retry=self.request(token,'/research/'+ident,None,min(25,remaining-delay))
            if status==429:
                delay=max(3,retry)
                continue
            if status!=200 or not isinstance(data,dict):
                raise Unavailable('Research status unavailable. Do not resubmit. Request id '+ident)
            delay=min(delay+1,8)
        if data.get('status')!='completed':
            raise Unavailable('Research did not complete. Do not resubmit.')
        return data

def local_router():
    vault=load_vault()
    return Router(vault['tokens'],Cooldowns(ROOT/'health.sqlite3',vault['id']),Transport())

S={'type':'string'}
B={'type':'boolean'}
SA={'type':'array','items':S}
def choice(*values): return {'type':'string','enum':list(values)}
def number(lo,hi): return {'type':'integer','minimum':lo,'maximum':hi}
def tool(name,description,required,fields):
    return {'name':'tavily_'+name,'description':description,
            'inputSchema':{'type':'object','properties':fields,'required':[required],'additionalProperties':False},
            'annotations':{'readOnlyHint':True,'openWorldHint':True,'idempotentHint':False,'destructiveHint':False}}
META={'include_usage':B,'include_favicon':B}
FORM={'format':choice('markdown','text'),'extract_depth':choice('basic','advanced')}
SITE={'url':S,'instructions':S,'max_depth':number(1,5),'max_breadth':number(1,500),'limit':number(1,500),
      'select_paths':SA,'select_domains':SA,'exclude_paths':SA,'exclude_domains':SA,
      'allow_external':B,'include_usage':B}
FILE={'type':'object','properties':{'name':S,'data':S,'type':choice('base64')},'required':['name','data'],'additionalProperties':False}
TOOLS=[
  tool('search','Search the web with Tavily. Returns source URLs, titles and excerpts. Use extract to verify a page.','query',{
     'query':S,'search_depth':choice('basic','advanced','fast','ultra-fast'),'max_results':number(0,20),
     'topic':choice('general','news','finance'),'time_range':choice('day','week','month','year','d','w','m','y'),
     'start_date':S,'end_date':S,'country':S,'include_domains':SA,'exclude_domains':SA,
     'max_age_hours':{**number(-1,720),'description':'Allowed age of cached pages in hours. 0 forces live fetching.'},
     'include_published_date':B,'filter_by_published_date':B,'include_images':B,
     'include_image_descriptions':B,'include_raw_content':B,'exact_match':B,'chunks_per_source':number(1,5),**META}),
  tool('extract','Read a known webpage or up to 20 URLs with Tavily. Check failed_results.','urls',{
     'urls':{**SA,'minItems':1,'maxItems':20},'query':S,'chunks_per_source':number(1,5),'include_images':B,**FORM,**META}),
  tool('map','List URLs within a site without extracting page bodies. Set a small limit.','url',SITE),
  tool('crawl','Read content from linked pages of a site with a bounded limit.','url',{
     **SITE,**FORM,**META,'chunks_per_source':number(1,5)}),
  tool('research','Run a cited multi-source Tavily research job. Use mini for focused questions. Do not repeat a submitted job.','input',{
     'input':S,'model':choice('mini','pro','auto'),'files':{'type':'array','items':FILE,'maxItems':5}})]
SCHEMAS={t['name']:t['inputSchema'] for t in TOOLS}

def validate(value,schema):
    kind=schema['type']
    if type(value) is not {'object':dict,'integer':int,'string':str,'boolean':bool,'array':list}[kind]:
        raise BadInput('Parameter type mismatch.')
    if kind=='object':
        if set(value)-schema['properties'].keys() or set(schema.get('required',[]))-value.keys():
            raise BadInput('Unknown or missing parameter.')
        for key,part in value.items():
            validate(part,schema['properties'][key])
    if kind=='array':
        if not schema.get('minItems',0)<=len(value)<=schema.get('maxItems',1000): raise BadInput('List length out of range.')
        for part in value: validate(part,schema['items'])
    if kind=='integer' and not schema['minimum']<=value<=schema['maximum']: raise BadInput('Number out of range.')
    if 'enum' in schema and value not in schema['enum']: raise BadInput('Value outside allowed parameters.')

def message(text):
    return {'isError':True,'content':[{'type':'text','text':text}]}

def execute(name,params,router,cancel):
    try:
        if name not in SCHEMAS or type(params)!=dict:
            raise BadInput('Unknown tool or bad arguments.')
        args={k:v for k,v in params.items() if v is not None}
        validate(args,SCHEMAS[name])
        if re.search(r'tvly-[a-zA-Z0-9_.-]{15,}',compact(args)): raise BadInput('Never include keys in tool arguments.')
        if name in ('tavily_crawl','tavily_map'): args.setdefault('limit',10)
        if not router: raise Unavailable('Key store unavailable')
        result=router.run(name[7:],args,cancel)
        out=compact(result)
        if any(k in out for k in router.keys):
            raise Unavailable('Credential-like response blocked')
        return {'isError':False,'content':[{'type':'text','text':out}],'structuredContent':result}
    except Cancelled:
        return message('Request cancelled.')
    except Unavailable as exc:
        return message(FALLBACK+' Reason: '+str(exc))
    except BadInput as exc:
        return message(str(exc))
    except Exception:
        return message(FALLBACK)

def serve():
    # A fresh vault snapshot per call. A submitted research job retains its original key.
    transition=threading.Lock()
    write_lock=threading.Lock()
    pending={}
    control=threading.Lock()
    pool=ThreadPoolExecutor(max_workers=4)
    def send(ident,result=None,code=None,msg=None):
        obj={'jsonrpc':'2.0','id':ident}
        if code is not None: obj['error']={'code':code,'message':msg}
        else: obj['result']=result
        with write_lock:
            sys.stdout.buffer.write((compact(obj)+'\n').encode('utf-8'))
            sys.stdout.buffer.flush()
    def call(ident,params,signal):
        router=None
        try:
            try:
                router=local_router()
                router.transition=transition
            except Exception:
                router=None
            result=execute(params.get('name'),params.get('arguments',{}),router,signal)
            if not signal.is_set(): send(ident,result)
        finally:
            if router: router.pauses.close()
            with control: pending.pop(ident,None)
    try:
        for line in sys.stdin.buffer:
            if not line.strip(): continue
            try: obj=json.loads(line)
            except Exception:
                send(None,code=-32700,msg='Parse error')
                continue
            if not isinstance(obj,dict) or obj.get('jsonrpc')!='2.0':
                send(None,code=-32600,msg='Invalid request')
                continue
            method=obj.get('method')
            ident=obj.get('id')
            params=obj.get('params') or {}
            if not isinstance(params,dict):
                if ident is not None: send(ident,code=-32602,msg='Invalid params')
                continue
            if method=='notifications/cancelled':
                req=params.get('requestId')
                if isinstance(req,(str,int)):
                    with control:
                        if req in pending: pending[req].set()
                continue
            if not isinstance(ident,(int,str)) or not method: continue
            if method=='initialize':
                pv=params.get('protocolVersion')
                versions=('2024-11-05','2025-03-26','2025-06-18','2025-11-25')
                send(ident,{'protocolVersion':pv if pv in versions else versions[-1],
                        'capabilities':{'tools':{'listChanged':False}},
                        'serverInfo':{'name':'tavily-local','version':VERSION},
                        'instructions':'Use these Tavily tools for web tasks. On TAVILY_UNAVAILABLE, use Codex built-in web search if allowed by the user.'})
            elif method=='ping': send(ident,{})
            elif method=='tools/list': send(ident,{'tools':TOOLS})
            elif method=='tools/call':
                with control:
                    if ident in pending or len(pending)>=32:
                        send(ident,code=-32600,msg='Duplicate id or full queue')
                        continue
                    signal=threading.Event()
                    pending[ident]=signal
                pool.submit(call,ident,params,signal)
            elif method in ('resources/list','resources/templates/list','prompts/list'):
                send(ident,{{'resources/list':'resources','resources/templates/list':'resourceTemplates','prompts/list':'prompts'}[method]:[]})
            else: send(ident,code=-32601,msg='Method not found')
    finally:
        with control:
            for x in pending.values(): x.set()
        pool.shutdown(wait=True,cancel_futures=True)

if __name__=='__main__':
    if len(sys.argv)!=1: sys.exit('Usage: server.py')
    serve()

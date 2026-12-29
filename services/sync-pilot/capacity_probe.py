import os, sys, json, time, socket, struct, gzip, tempfile, subprocess, threading, urllib.request, urllib.error, http.cookiejar, secrets, sqlite3
from pathlib import Path
import psutil
RELAY=Path(sys.argv[1]).resolve()

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0)); return s.getsockname()[1]
def request(url, data=None, method=None, headers=None, opener=None):
    req=urllib.request.Request(url,data=data,method=method,headers=headers or {})
    try:
        with (opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))).open(req, timeout=120) as r:
            return r.status,r.headers,r.read()
    except urllib.error.HTTPError as e:return e.code,e.headers,e.read()
def jreq(url,obj,opener):
    status,h,b=request(url,json.dumps(obj).encode(),headers={'Content-Type':'application/json'},opener=opener)
    return status,json.loads(b) if b else {}
def varint(n):
    out=bytearray()
    while n>=128:out.append((n&127)|128);n>>=7
    out.append(n);return bytes(out)
def i(f,n):return varint(f<<3)+varint(n)
def msg(f,data):
    if isinstance(data,str):data=data.encode()
    return varint((f<<3)|2)+varint(len(data))+data
def fl(f,n):return varint((f<<3)|5)+struct.pack('<f',n)
def payload(n, chapters, version):
    t=1700000000000+version*60000
    parts=[]
    for k in range(n):
        prefix=f'/fixture-manga/{k:05d}'
        # Deliberately fake localized titles, URLs and author data. No media.
        m=i(1,12345)+msg(2,prefix)+msg(3,f'Synthetic manga collection {k:05d}')+msg(5,'Synthetic author')+msg(6,'Original fixture description. '*10)+msg(9,f'https://example.invalid/art/{k:05d}.jpg')+i(13,t-60000)+i(100,1)+i(106,t)+i(109,version)+i(111,1)
        for c in range(chapters):
            url=prefix+f'/chapter/{c+1:04d}'
            read=c<chapters//3
            page=5+version if c==chapters//3 else 0
            ch=msg(1,url)+msg(2,f'Chapter {c+1}')+msg(3,'Fixture group')+i(4,int(read))+i(6,page)+i(7,t-60000)+fl(9,c+1)+i(10,c)+i(11,t)+i(12,version)
            m+=msg(16,ch)
        m+=msg(104,msg(1,prefix+f'/chapter/{chapters//3+1:04d}')+i(2,t)+i(3,5000))
        parts.append(msg(1,m))
    parts.append(msg(101,msg(1,'Synthetic source')+i(2,12345)))
    return b''.join(parts)
def run(n,chapters, libraries=1):
    with tempfile.TemporaryDirectory(prefix='tsugi-pilot-capacity-') as tmp:
        root=Path(tmp); p=port();url=f'http://127.0.0.1:{p}/api'
        (root/'config.toml').write_text(f'host = "127.0.0.1"\nport = {p}\ncheckForUpdates = false\nlogLevel = "WARN"\nsyncHistoryLimit = 3\nsyncMaxBodySizeMB = 8\n')
        logs=open(root/'log','wb')
        proc=subprocess.Popen([str(RELAY),'--config',str(root)],cwd=root,stdout=logs,stderr=logs,env={**os.environ,'GOMAXPROCS':'1','GOMEMLIMIT':'300MiB'})
        stats={'rss':0,'disk':0};stop=threading.Event()
        def sampler():
            while not stop.wait(.1):
                try:
                    stats['rss']=max(stats['rss'],psutil.Process(proc.pid).memory_info().rss)
                    stats['disk']=max(stats['disk'],sum(f.stat().st_size for f in root.glob('syncyomi.db*')))
                except (psutil.Error,OSError):pass
        th=threading.Thread(target=sampler);th.start()
        try:
            for _ in range(120):
                try:
                    if request(url+'/healthz/readiness')[0]==200:break
                except OSError:pass
                time.sleep(.2)
            else:raise RuntimeError('service unavailable')
            admin=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            acc={'username':'fixture','password':secrets.token_urlsafe(24)}
            assert jreq(url+'/auth/onboard',acc,admin)[0]==204;assert jreq(url+'/auth/login',acc,admin)[0]==204
            invited=[]
            for j in range(libraries):
                status,key=jreq(url+'/keys',{'name':f'synthetic-library-{j}','scopes':[]},admin);assert status==201
                invited.append(key['key'])
            status,key2=jreq(url+'/keys',{'name':'empty-library','scopes':[]},admin);assert status==201
            elapsed=[]; wire_sizes=[]
            for j,token in enumerate(invited):
                headers={'X-API-Token':token,'X-Device-ID':'phone-fixture','X-App-Name':'Komikku-fixture','Content-Type':'application/octet-stream','Content-Encoding':'gzip'}
                etag=None
                for v in range(1,4):
                    raw=payload(n,chapters,v);wire=gzip.compress(raw,compresslevel=5);wire_sizes.append((len(raw),len(wire)))
                    start=time.monotonic();h={**headers,**({'If-Match':etag} if etag else {})}
                    st,rh,_=request(url+'/sync/content',wire,method='PUT',headers=h);assert st==200,(st,n)
                    st,rh,canonical=request(url+'/sync/v2/merge',gzip.compress(b''),method='POST',headers={**headers,'X-Device-ID':'desktop-fixture','X-Sync-Cursor':'0','X-Sync-Full':'true'})
                    assert st==200,(st,n,len(canonical));assert len(canonical)>0
                    elapsed.append(round(time.monotonic()-start,2))
                    st,rh,_=request(url+'/sync/content',headers={'X-API-Token':token});assert st==200;etag=rh['ETag']
            empty=request(url+'/sync/content',headers={'X-API-Token':key2['key']})[0];assert empty==404
            assert request(url+'/keys',headers={'X-API-Token':invited[0]})[0] in (401,403)
            time.sleep(.4); current={f.name:f.stat().st_size for f in root.glob('syncyomi.db*')}
            print(json.dumps({'libraries':libraries,'titles_per_library':n,'chapters_per_library':n*chapters,'raw_snapshot_MB':round(wire_sizes[-1][0]/1e6,2),'gzip_snapshot_MB':round(wire_sizes[-1][1]/1e6,2),'write_merge_seconds':elapsed,'peak_service_RSS_MB':round(stats['rss']/1e6,2),'peak_DB_WAL_MB':round(stats['disk']/1e6,2),'end_files_MB':{k:round(v/1e6,2) for k,v in current.items()},'isolated':True}),flush=True)
        finally:
            proc.terminate()
            try:proc.wait(timeout=15)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
            stop.set();th.join();logs.close()
run(370,60,3)
run(1000,60,3)

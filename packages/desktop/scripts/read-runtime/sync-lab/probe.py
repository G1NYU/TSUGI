import argparse, base64, json, os, secrets, socket, subprocess, tempfile, time, urllib.request, urllib.error, http.cookiejar
from pathlib import Path
# Test only: official checksum-verified runtimes and an original synthetic extension.
# All data and credentials are generated in disposable directories; loopback only.

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0)); return s.getsockname()[1]

def request(url, data=None, method=None, headers=None, opener=None):
    req=urllib.request.Request(url,data=data,method=method,headers=headers or {})
    try:
        with (opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))).open(req, timeout=15) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()

def jreq(url,obj=None,headers=None,opener=None):
    code, h, body=request(url, json.dumps(obj).encode() if obj is not None else None, headers={**(headers or {}),'Content-Type':'application/json'},opener=opener)
    return code, json.loads(body) if body else None

def wait_until(fn, timeout=75):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        try:
            if fn():return
        except (urllib.error.URLError,TimeoutError,ConnectionError):pass
        time.sleep(.5)
    raise RuntimeError('readiness timed out')

def main():
    parser=argparse.ArgumentParser(description='Isolated SyncYomi ↔ Suwayomi compatibility probe, not a stock Android test')
    parser.add_argument('--relay',required=True,type=Path,help='Verified SyncYomi 1.9.1 executable')
    parser.add_argument('--runtime',required=True,type=Path,help='Verified Suwayomi v2.4.2373 Linux bundle directory')
    parser.add_argument('--fixture',required=True,type=Path,help='Original synthetic 12-page fixture JAR')
    parser.add_argument('--gateway',required=True,type=Path,help='Built test-only gateway harness')
    args=parser.parse_args(); relay_exe=args.relay.resolve(strict=True); runtime=args.runtime.resolve(strict=True); fixture_jar=args.fixture.resolve(strict=True)
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='sync-test-') as root:
        root=Path(root); sync=root/'relay'; sync.mkdir(); engine=root/'engine'; engine.mkdir()
        p1,p2=port(),port(); relay=f'http://127.0.0.1:{p1}/api'; gql_url=f'http://127.0.0.1:{p2}/api/graphql'
        (sync/'config.toml').write_text(f'host = "127.0.0.1"\nport = {p1}\ncheckForUpdates = false\nlogLevel = "INFO"\n')
        password=secrets.token_urlsafe(24)
        (engine/'server.conf').write_text(f'server.ip = "127.0.0.1"\nserver.port = {p2}\nserver.webUIEnabled = false\nserver.initialOpenInBrowserEnabled = false\nserver.systemTrayEnabled = false\nserver.kcefEnabled = false\nserver.authMode = "basic_auth"\nserver.authUsername = "fixture"\nserver.authPassword = "{password}"\nserver.extensionRepos = []\nserver.globalUpdateInterval = 0\n')
        procs=[]
        with (root/'relay.log').open('wb') as l1, (root/'engine.log').open('wb') as l2:
            try:
                procs.append(subprocess.Popen([str(relay_exe),'--config',str(sync)],stdout=l1,stderr=l1,cwd=sync))
                procs.append(subprocess.Popen([str(runtime/'jre/bin/java'),'-Xmx768m','-Djava.awt.headless=true',f'-Dsuwayomi.tachidesk.config.server.rootDir={engine}',f'-Dsuwayomi.tachidesk.config.server.port={p2}','-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1','-Dsuwayomi.tachidesk.config.server.webUIEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiHost=""','-Dsuwayomi.tachidesk.config.server.syncYomiApiKey=""','-Dsuwayomi.tachidesk.config.server.syncInterval=0s','-jar',str(runtime/'bin/Suwayomi-Server.jar')],stdout=l2,stderr=l2,cwd=engine))
                wait_until(lambda: request(relay+'/healthz/readiness')[0]==200)
                print('SYNCYOMI readiness: PASS',flush=True)
                jar=http.cookiejar.CookieJar(); admin=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(jar)); account={'username':'fixture','password':secrets.token_urlsafe(24)}
                assert jreq(relay+'/auth/onboard',account,opener=admin)[0]==204
                assert jreq(relay+'/auth/login',account,opener=admin)[0]==204
                status,key_info=jreq(relay+'/keys',{'name':'synthetic-library','scopes':[]},opener=admin)
                print('API key creation',status, list(key_info or {}),flush=True); assert status==201
                token=key_info.get('apikey') or key_info.get('key') or key_info.get('api_key') or key_info.get('apiKey')
                assert token
                headers={'Authorization':'Basic '+base64.b64encode(f'fixture:{password}'.encode()).decode()}
                def gql(query,vars=None):
                    status,res=jreq(gql_url,{'query':query,'variables':vars or {}},headers=headers)
                    if status!=200 or res.get('errors'): raise ValueError(f'GraphQL status {status}, errors: '+str([x.get('message') for x in (res or {}).get('errors',[])])[:300])
                    return res['data']
                def engine_ready():
                    try:return bool(gql('{ __typename }'))
                    except (ValueError,TypeError):return False
                wait_until(engine_ready)
                print('SUWAYOMI readiness: PASS', flush=True)
                assert gql('{aboutServer{version}}')['aboutServer']['version']=='v2.4.2373'
                # Install only the original, locally compiled TSUGI test fixture.
                boundary='fixture-'+secrets.token_hex(16)
                part=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="original-fixture.jar"\r\nContent-Type: application/java-archive\r\n\r\n'.encode()+fixture_jar.read_bytes()+f'\r\n--{boundary}--\r\n'.encode())
                install_status,_,_=request(gql_url.replace('/api/graphql','/api/v1/extension/install'),part,method='POST',headers={**headers,'Content-Type':'multipart/form-data; boundary='+boundary})
                print('Original fixture extension install:',install_status,flush=True)
                assert install_status in (200,201,204)
                source=gql('{sources(first:100){nodes{id name}}}')['sources']['nodes']; assert any(x['id']=='12345' for x in source)
                # Test two isolated remote libraries and deny admin access via device key.
                code,key2=jreq(relay+'/keys',{'name':'separate-library','scopes':[]},opener=admin);assert code==201
                remote_headers={'X-API-Token':token,'X-Device-ID':'phone-fixture','X-App-Name':'Komikku-fixture','Content-Type':'application/octet-stream'}
                assert request(relay+'/keys',headers=remote_headers)[0] in (401,403)
                assert request(relay+'/sync/content',headers={'X-API-Token':key2['key']})[0]==404
                assert request(relay+'/sync/content',headers={'X-API-Token':'invalid'})[0]==401
                print('Library separation and admin isolation: PASS',flush=True)
                # Raw synthetic wire record, not from a real Android session.
                import struct
                def vint(n):
                    out=bytearray()
                    while n>=128:out.append((n&127)|128);n>>=7
                    out.append(n);return bytes(out)
                def i(f,n):return vint(f<<3)+vint(n)
                def msg(f,data):
                    if isinstance(data,str):data=data.encode()
                    return vint((f<<3)|2)+vint(len(data))+data
                def fl(f,n):return vint((f<<3)|5)+struct.pack('<f',n)
                def snapshot(page,version,ts):
                    url='/original-comic/chapter-1'
                    chapter=msg(1,url)+msg(2,'Chapter 1')+i(6,page)+i(7,ts)+fl(9,1)+i(10,1)+i(11,ts)+i(12,version)
                    history=msg(1,url)+i(2,ts)+i(3,5000)
                    manga=i(1,12345)+msg(2,'/original-comic')+msg(3,'Synthetic sync title')+i(13,ts)+msg(16,chapter)+i(100,1)+msg(104,history)+i(106,ts)+i(109,version)+i(111,1)
                    return msg(1,manga)+msg(101,msg(1,'Synthetic source')+i(2,12345))
                t=int(time.time()*1000)-5000
                payload=snapshot(7,1,t)
                first_code,first_h,_=request(relay+'/sync/content',payload,method='PUT',headers=remote_headers);assert first_code==200
                initial_etag=first_h['ETag']
                assert request(relay+'/sync/content',headers={'X-API-Token':key2['key']})[0]==404
                print('Legacy phone-format upload: PASS',flush=True)
                def sync_once():
                    # Each explicit native session gives the JVM a disposable local token.
                    gateway=subprocess.Popen([str(args.gateway.resolve(strict=True))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
                    gateway.stdin.write(json.dumps({'base':relay.removesuffix('/api'),'token':token})+'\n');gateway.stdin.flush()
                    address=json.loads(gateway.stdout.readline())
                    settings={'syncYomiHost':address['address'],'syncYomiApiKey':address['capability'],'syncYomiEnabled':True,'syncInterval':'0s','syncDataManga':True,'syncDataChapters':True,'syncDataHistory':True,'syncDataTracking':False,'syncDataCategories':False}
                    try:
                        result=gql('mutation($input:SetSettingsInput!){setSettings(input:$input){settings{syncYomiEnabled syncYomiHost syncInterval syncDataManga syncDataChapters syncDataHistory syncDataTracking syncDataCategories}}}',{'input':{'settings':settings}})
                        print('sync config flags:',result['setSettings']['settings']['syncYomiEnabled'],repr(result['setSettings']['settings']['syncInterval']),flush=True)
                        assert result['setSettings']['settings']['syncYomiEnabled'] and result['setSettings']['settings']['syncInterval']=='PT0S'
                        prior=gql('{lastSyncStatus{startDate state}}')['lastSyncStatus']; prior_id=prior['startDate'] if prior else None
                        result=gql('mutation{startSync(input:{}){result}}')['startSync']['result']; print('start sync accepted:',result,flush=True);assert result=='SUCCESS'
                        end=time.monotonic()+80
                        while time.monotonic()<end:
                            status=gql('{lastSyncStatus{startDate endDate state backupRestoreId}}')['lastSyncStatus']
                            if status and status['startDate']!=prior_id and status.get('endDate'):
                                print('sync result:',status['state'],'endDate type:',type(status['endDate']).__name__,flush=True)
                                assert status['state']=='SUCCESS',status
                                break
                            time.sleep(.1)
                        else: raise RuntimeError('sync completion timed out')
                        settings.update({'syncYomiEnabled':False,'syncYomiHost':'','syncYomiApiKey':''})
                        dis=gql('mutation($input:SetSettingsInput!){setSettings(input:$input){settings{syncYomiEnabled syncYomiHost syncInterval}}}',{'input':{'settings':settings}})
                        assert dis['setSettings']['settings']['syncYomiEnabled']==False
                        snapshot_url=gql('mutation{createBackup(input:{flags:{includeManga:true,includeChapters:true,includeCategories:false,includeTracking:false,includeHistory:true,includeClientData:false,includeServerSettings:false}}){url}}')['createBackup']['url']
                        code,_,data=request(gql_url.replace('/api/graphql','')+snapshot_url,headers=headers)
                        assert code==200
                        import gzip
                        local=root/'fixture-readback.proto';local.write_bytes(gzip.decompress(data))
                        gateway.stdin.write(str(local)+'\n');gateway.stdin.flush()
                        line=gateway.stdout.readline().strip()
                        assert line=='PASS: production gateway and exact progress verification',line
                        assert gateway.wait(timeout=10)==0
                        # The actual service key must never be in the JVM config.
                        assert token not in (engine/'server.conf').read_text()
                        print(line,flush=True)
                        return status['state']
                    finally:
                        if gateway.poll() is None: gateway.terminate();gateway.wait(timeout=10)
                state=sync_once(); assert state=='SUCCESS', state
                def chapter():
                    return gql('{mangas(condition:{inLibrary:true},first:10){nodes{id sourceId url title chapters{nodes{id url lastPageRead isRead}}}}}')['mangas']['nodes'][0]
                first=chapter(); print('PC loaded the expected synthetic title and chapter',flush=True)
                assert first['sourceId']=='12345' and first['url']=='/original-comic'
                c=first['chapters']['nodes'][0];assert c['lastPageRead']==7 and c['url']=='/original-comic/chapter-1' and not c['isRead']
                print('Phone-format → actual engine page 8: PASS',flush=True)
                pages=gql('mutation($input:FetchChapterPagesInput!){fetchChapterPages(input:$input){pages chapter{id pageCount lastPageRead isRead}}}',{'input':{'chapterId':c['id']}})['fetchChapterPages']
                assert pages['chapter']['pageCount']==12 and pages['chapter']['lastPageRead']==7
                print('Actual source page list: 12 pages, resume at page 8: PASS',flush=True)
                # Same fixed updateChapter operation the desktop's native save uses.
                changed=gql('mutation($input:UpdateChapterInput!){updateChapter(input:$input){chapter{id isRead lastPageRead}}}',{'input':{'id':c['id'],'patch':{'lastPageRead':9}}})['updateChapter']['chapter']
                assert changed['lastPageRead']==9 and not changed['isRead'], changed
                state=sync_once(); assert state=='SUCCESS',state
                code,h,wire=request(relay+'/sync/content',headers=remote_headers);assert code==200
                # Narrow independent wire decode of chapter page field; no third-party media.
                def fields(raw):
                    def read(pos):
                        val=shift=0
                        while True:
                            b=raw[pos];pos+=1;val|=(b&127)<<shift;shift+=7
                            if not b&128:return val,pos
                    pos=0
                    while pos<len(raw):
                        tag,pos=read(pos); kind=tag&7; field=tag>>3
                        if kind==0: value,pos=read(pos)
                        elif kind==2: size,pos=read(pos);value=raw[pos:pos+size];pos+=size
                        elif kind in (1,5): size=8 if kind==1 else 4;value=raw[pos:pos+size];pos+=size
                        else:raise ValueError('unsupported wire')
                        yield field,value
                import gzip
                if wire.startswith(b'\x1f\x8b'):wire=gzip.decompress(wire)
                m=[dict(fields(v)) for n,v in fields(wire) if n==1]
                assert any(row[2]==b'/original-comic' and row[1]==12345 for row in m)
                c=next(dict(fields(v)) for n,v in fields(next(v for n,v in fields(wire) if n==1)) if n==16 and dict(fields(v)).get(1)==b'/original-comic/chapter-1')
                assert c[6]==9, c.get(6)
                print('Actual engine → legacy phone-format page 10: PASS',flush=True)
                print('Payload bytes (one-title fixture):',len(wire),flush=True)
                # ETag race and stale logical record are two different hazards.
                etag=h['ETag']; assert etag!=initial_etag
                code,_,_=request(relay+'/sync/content',snapshot(3,1,t),method='PUT',headers={**remote_headers,'If-Match':initial_etag});assert code==412,code
                print('Stale ETag race rejected: PASS',flush=True)
                code,_,_=request(relay+'/sync/content',snapshot(3,1,t),method='PUT',headers={**remote_headers,'If-Match':etag});assert code==200,code
                code,h,wire=request(relay+'/sync/content',headers=remote_headers);assert code==200
                def exact_chapter(raw):
                    if raw.startswith(b'\x1f\x8b'):raw=gzip.decompress(raw)
                    manga=next(v for n,v in fields(raw) if n==1 and dict(fields(v)).get(1)==12345 and dict(fields(v)).get(2)==b'/original-comic')
                    return next(dict(fields(v)) for n,v in fields(manga) if n==16 and dict(fields(v)).get(1)==b'/original-comic/chapter-1')
                assert exact_chapter(wire)[6]==3
                print('LIMIT: legacy raw GET echoes stale v1 payload before canonical merge',flush=True)
                code,_,canonical=request(relay+'/sync/v2/snapshot',headers=remote_headers);assert code==200 and exact_chapter(canonical)[6]==9
                print('Canonical v2 snapshot preserves newer desktop progress: PASS',flush=True)
                state=sync_once(); assert state=='SUCCESS' and chapter()['chapters']['nodes'][0]['lastPageRead']==9
                print('Actual desktop not rewound after stale logical upload: PASS',flush=True)
                code,h,wire=request(relay+'/sync/content',headers=remote_headers);assert code==200
                newest_version=exact_chapter(canonical)[12]+1
                # Explicit phone progress after desktop has gone offline; relay still reachable.
                procs[-1].terminate();procs[-1].wait(timeout=15)
                code,_,_=request(relay+'/sync/content',snapshot(10,newest_version,int(time.time()*1000)),method='PUT',headers={**remote_headers,'If-Match':h['ETag']});assert code==200
                code,_,wire=request(relay+'/sync/content',headers=remote_headers);assert code==200 and exact_chapter(wire)[6]==10
                print('Phone-format update while desktop is off: PASS',flush=True)
                # Restart desktop with same isolated profile and read relay changes.
                procs.append(subprocess.Popen([str(runtime/'jre/bin/java'),'-Xmx768m','-Djava.awt.headless=true',f'-Dsuwayomi.tachidesk.config.server.rootDir={engine}',f'-Dsuwayomi.tachidesk.config.server.port={p2}','-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1','-Dsuwayomi.tachidesk.config.server.webUIEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiEnabled=false','-Dsuwayomi.tachidesk.config.server.syncYomiHost=""','-Dsuwayomi.tachidesk.config.server.syncYomiApiKey=""','-Dsuwayomi.tachidesk.config.server.syncInterval=0s','-jar',str(runtime/'bin/Suwayomi-Server.jar')],stdout=l2,stderr=l2,cwd=engine))
                wait_until(engine_ready)
                state=sync_once(); assert state=='SUCCESS',state
                assert chapter()['chapters']['nodes'][0]['lastPageRead']==10
                print('Desktop restart resumes exact newer page 11: PASS',flush=True)
                code,_,_=request(relay+'/sync/content',headers={'X-API-Token':key2['key']});assert code==404
                print('Unrelated user still has no library data: PASS',flush=True)

                return 0
            finally:
                for p in reversed(procs):
                    if p.poll() is None:p.terminate()
                    try:p.wait(timeout=10)
                    except subprocess.TimeoutExpired:p.kill();p.wait()
                for kind in ['relay','engine']:
                    lines=(root/f'{kind}.log').read_text(errors='replace').splitlines()
                    markers={s for s in ['ExceptionInInitializerError','ClassScanner','Address already in use','Error','Unauthorized','Shutting down'] if any(s in x for x in lines)}
                    print(f'{kind} log fixed markers: {sorted(markers)}',flush=True)
if __name__=='__main__':main()

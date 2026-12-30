"""Six explicitly reviewed publishers' dynamic genre cache and filtered catalogue proof.
Run only in the inspected --network none, nonroot, readonly OCI container.
"""
import base64, errno, hashlib, http.client, io, json, os, pathlib, re, secrets, socket, struct, subprocess, threading, time, urllib.parse, zipfile, zlib
ROOT=pathlib.Path("/opt/fixture")
DATA=pathlib.Path("/tmp/catalogue-lab")
name=os.environ["LAB_SOURCE"]
mode=os.environ["LAB_LOADER"]
assert mode in ("original","pinned","negative")
rows={row["name"]:row for row in json.loads((ROOT/"sources.json").read_text())}
row=rows[name]
host,=row["hosts"]
IDS=row["ids"];version=row["version"];code=row["code"];classes=row["classes"];size=row["size"];DIGEST=row["digest"];PKG=row["pkg"]
CASE=ROOT/name
base=row["base"]
assert os.geteuid()==10001 and os.getegid()==10001
status=pathlib.Path("/proc/self/status").read_text()
assert re.search(r"^CapEff:\s+0+$",status,re.M) and re.search(r"^NoNewPrivs:\s+1$",status,re.M)
assert [n for _,n in socket.if_nameindex()]==["lo"]
assert len(pathlib.Path("/proc/net/route").read_text().splitlines())==1
with socket.socket() as test:
    test.settimeout(1)
    try:test.connect(("192.0.2.1",9))
    except OSError as e:assert e.errno in (errno.ENETUNREACH,errno.EHOSTUNREACH),e
    else:raise AssertionError("external route exists")
try:(ROOT/"write-must-fail").touch(exist_ok=False)
except OSError as e:assert e.errno in (errno.EROFS,errno.EACCES),e
else:raise AssertionError("fixture root writable")
assert not pathlib.Path("/var/run/docker.sock").exists()
assert {row[4][0] for row in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)}=={"127.0.0.1"}
try:
    with socket.socket(socket.AF_INET6) as test6:
        test6.settimeout(1)
        try:test6.connect(("2001:db8::1",9))
        except OSError as e:assert e.errno in (errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EAFNOSUPPORT),e
        else:raise AssertionError("external IPv6 route exists")
except OSError as e:
    assert e.errno==errno.EAFNOSUPPORT
print("PUBLISHER_OCI_IN_CONTAINER_ISOLATION_OK "+name,flush=True)
DATA.mkdir(mode=0o700)
os.chdir(DATA)
java=str(ROOT/"jre/bin/java")
clean_env={"PATH":str(ROOT/"jre/bin"),"HOME":str(DATA),"TMPDIR":str(DATA),"LANG":"C.UTF-8"}
native=ROOT/"native/libzstd-kmp.so"
assert not os.access(native,os.W_OK)
native_digest=hashlib.sha256(native.read_bytes()).hexdigest()
expected_native="81dcfd240cbb7a6952b69138e8605bea486c73a478d218fb787540742f6b2b7c"
cp_original=":".join(str(ROOT/"host"/n) for n in ("mango-host.jar","runtime.jar","bcprov.jar"))
cp= str(ROOT/"loader")+":"+cp_original if mode!="original" else cp_original
if mode=="negative":
    assert native_digest!=expected_native
    subprocess.run([java,"-cp",cp,"TsugiPinnedHostMain","--native-refusal-probe"],env=clean_env,check=True,timeout=20)
    raise SystemExit(0)
assert native_digest==expected_native
jar=(CASE/"source.jar").read_bytes()
assert len(jar)==size and hashlib.sha256(jar).hexdigest()==DIGEST
subprocess.run([java,"-cp",str(ROOT),"VerifyJar",str(CASE/"source.jar"),str(classes)],env=clean_env,check=True,timeout=20)
# Only authored safe catalogue metadata. No chapter, cover/image, login, challenge or other response.
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import ssl
seen=[]
filtered_seen=[]
genre_seen=[]
GENRE="Fixture Genre"
SLUG="fixture-genre"
FILTERED=99
reopening=False
def title(n):return "Fixture First" if n==1 else ("Fixture Second" if n==2 else ("Fixture Filtered" if n==FILTERED else "Fixture Extra "+str(n)))
def loc(n):
    if name in ("atsumaru","inkora","baetoon"):return "fixture-"+str(n)
    if name=="mangadna":return "/manga/fixture-"+str(n)
    if name=="mangago":return "/read-manga/fixture-"+str(n)
    return "/fixture-"+str(n)
def cover(n):return "https://"+host+"/fixture-cover-"+str(n)+".png"  # Never served or fetched.
def atsu(n):return {"id":loc(n),"title":title(n),"largeImage":None,"posterMedium":None,"medium":"Comic"}
class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def output(self,status,body,mime="application/json"):
        if isinstance(body,str):body=body.encode()
        elif not isinstance(body,bytes):body=json.dumps(body).encode()
        self.send_response(status);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
    def do_GET(self):
        parts=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(parts.query);path=parts.path
        if self.headers.get("Host") not in (host,host+":443"):return self.output(421,{})
        seen.append(path)
        # Exact ordinary dynamic genre metadata; disallow new requests on fresh-cache reopen.
        genres={"baetoon":"/advanced-search","mangadna":"/","atsumaru":"/api/explore/availableFilters","mangabuddy":"/genres","inkora":"/manhwa/index/genres","mangago":"/genre/all/"}
        if path==genres[name]:
            genre_seen.append(path)
            if reopening:return self.output(409,{"error":"fresh-cache reopen must not refetch"})
            if name=="baetoon":return self.output(200,'0:{"initialGenres":["Fixture Genre"]}\n',"text/x-component")
            if name=="mangadna":return self.output(200,'<a href="/genre/fixture-genre">Fixture Genre</a>',"text/html; charset=utf-8")
            if name=="atsumaru":return self.output(200,{"genres":[{"id":SLUG,"name":GENRE}],"tags":[],"types":[],"statuses":[]})
            if name=="mangabuddy":return self.output(200,{"data":{"items":[{"name":GENRE,"slug":SLUG}]}})
            if name=="inkora":return self.output(200,{"genres":[{"name":GENRE,"slug":SLUG}]})
            if name=="mangago":return self.output(200,'<div id="genre_panel"><div class="genre_select_div" _id="Fixture Genre"></div></div>',"text/html; charset=utf-8")
        # Actual source-specific filtered URL/query, not merely a filter display.
        if name=="baetoon" and path=="/api/titles/search":
            page=int(q.get("page",["1"])[0]);term=q.get("text",[""])[0].lower()
            selected=q.get("tag")==[GENRE]
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else (2 if term=="fixture second" else page)
            if n not in (1,2,FILTERED):return self.output(404,{})
            return self.output(200,{"data":[{"id":loc(n),"title":title(n),"coverNormal":cover(n),"author":"Fixture Author","tags":[GENRE],"status":"ongoing"}],"pagination":{"page":page,"totalPages":page if selected or term else 2}})
        if name=="atsumaru" and path=="/api/home2/popular":
            offset=int(q.get("offset",["0"])[0]);assert q.get("limit")==["40"]
            if offset==0:return self.output(200,{"items":[atsu(1)]+[atsu(n) for n in range(3,42)]})
            if offset==40:return self.output(200,{"items":[atsu(2)]})
        if name=="atsumaru" and path=="/collections/manga/documents/search":
            selected="genreIds:=`fixture-genre`" in q.get("filter_by",[""])[0]
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else 2
            if selected or q.get("q")==["Fixture Second"]:return self.output(200,{"page":1,"found":1,"hits":[{"document":atsu(n)}],"request_params":{"per_page":40}})
        if name=="mangabuddy" and path=="/titles/search":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0];selected=q.get("genres")==[SLUG]
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else (2 if term=="Fixture Second" else page)
            if n in (1,2,FILTERED):return self.output(200,{"data":{"items":[{"id":"fixture-id-"+str(n),"name":title(n),"cover":cover(n),"slug":"fixture-"+str(n)}],"pagination":{"has_next":page==1 and not term and not selected}}})
        if name=="mangadna" and path in ("/manga/page/1","/manga/page/2","/search","/genre/fixture-genre/1"):
            selected=path=="/genre/fixture-genre/1"
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else (2 if path.endswith("/2") or q.get("q")==["Fixture Second"] else 1)
            next_link='<ul id="blog-pager"><li class="next"><a href="/manga/page/2">Next</a></li></ul>' if n==1 else ""
            return self.output(200,f'<div class="page-item"><h3><a href="{loc(n)}">{title(n)}</a></h3><img src="{cover(n)}"></div>{next_link}',"text/html; charset=utf-8")
        if name=="inkora" and path=="/manhwa/index/advanced-search":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0];selected=q.get("genres")==[SLUG] and q.get("genres_mode")==["and"]
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else (2 if term=="Fixture Second" else page)
            if n in (1,2,FILTERED):return self.output(200,{"results":[{"id":loc(n),"title":title(n),"image":None}],"hasNextPage":n==1})
        if name=="mangago" and path in ("/genre/all/1/","/genre/all/2/","/r/l_search","/genre/Fixture%20Genre/1"):
            selected=path=="/genre/Fixture%20Genre/1"
            if selected:filtered_seen.append(path)
            n=FILTERED if selected else (1 if path=="/genre/all/1/" else 2)
            next_link='<ul><li class="current">1</li><li><a href="/genre/all/2/">Next</a></li></ul>' if n==1 else ""
            return self.output(200,f'<ul class="pic_list"><li><a class="thm-effect" href="{loc(n)}" title="{title(n)}"><img src="{cover(n)}"></a></li></ul>{next_link}',"text/html; charset=utf-8")
        return self.output(404,{"error":"only authored catalogue"})
server=ThreadingHTTPServer(("127.0.0.1",443),Fixture)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CASE/"fixture.pem",CASE/"fixture.key")
server.socket=ctx.wrap_socket(server.socket,server_side=True)
threading.Thread(target=server.serve_forever,daemon=True).start()
token=None
port=None
hostlog=None
out=None
proc=None
def start_host(suffix,expected_installed):
    global token,port,hostlog,out,proc
    token=secrets.token_hex(20)
    env=clean_env|{"MANGO_HOST_TOKEN":token,"MANGO_HOST_PORT":"0","MANGO_HOST_DATA":str(DATA),"MANGO_HOST_WATCH_STDIN":"1","MANGO_HOST_WEBVIEW":"0","MANGO_HOST_IDLE_SECONDS":"0","MANGO_HOST_CALL_TIMEOUT_SECONDS":"8","MANGO_RUNTIME_VERSION":"2.4.2373"}
    hostlog=DATA/("host-"+suffix+".log")
    out=hostlog.open("wb")
    start=time.monotonic()
    proc=subprocess.Popen([java,"-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1","-Djava.awt.headless=true",f"-Duser.home={DATA}",f"-Djava.io.tmpdir={DATA}",f"-Djavax.net.ssl.trustStore={CASE}/fixture.p12","-Djavax.net.ssl.trustStoreType=PKCS12","-Djavax.net.ssl.trustStorePassword=fixture-only","-cp",cp,("TsugiPinnedHostMain" if mode=="pinned" else "mango.host.MainKt")],stdin=subprocess.PIPE,stdout=out,stderr=subprocess.STDOUT,env=env)
    deadline=time.monotonic()+35
    while time.monotonic()<deadline and proc.poll() is None:
        assert hostlog.stat().st_size<=512*1024
        logs=hostlog.read_text(errors="replace")
        m=re.search(r"^MANGO_HOST_READY port=(\d+) protocol=7$",logs,re.M)
        if m:
            port=int(m[1])
            if mode=="pinned": assert "PINNED_ZSTD_PARENT_CLASS_ORIGIN_OK" in logs
            break
        time.sleep(0.05)
    else:raise AssertionError("host startup failed")
    assert call("GET","/health",authenticated=False,expect=401) is not None
    h=call("GET","/health");assert h["protocol"]==7 and h["installedExtensions"]==expected_installed
    print("ZSTD_READY_MS",name,mode,suffix,round((time.monotonic()-start)*1000),flush=True)
def stop_host():
    global proc,out
    if proc is None:return
    proc.stdin.close()
    try:
        assert proc.wait(timeout=8)==0
    except subprocess.TimeoutExpired:
        proc.kill();proc.wait(timeout=5);raise
    finally:
        out.close();out=None;proc=None
def call(method,path,body=None,authenticated=True,expect=200):
    conn=http.client.HTTPConnection("127.0.0.1",port,timeout=15)
    try:
        headers={"Connection":"close"}
        if authenticated:headers["Authorization"]="Bearer "+token
        if body is not None:headers["Content-Type"]="application/json";body=json.dumps(body).encode()
        conn.request(method,path,body=body,headers=headers)
        r=conn.getresponse();data=r.read(2*1024*1024+1)
        assert len(data)<=2*1024*1024 and r.getheader("X-Mango-Protocol")=="7"
        if r.status!=expect:raise AssertionError((method,path,r.status,data[:2000]))
        return json.loads(data)
    finally:conn.close()
def memory(label):
    smaps=pathlib.Path(f"/proc/{proc.pid}/smaps_rollup").read_text()
    d={k:int(v) for k,v in re.findall(r"^(Rss|Pss|Private_Clean|Private_Dirty):\s+(\d+) kB$",smaps,re.M)}
    assert len(d)==4
    print("ZSTD_PROCESS_MEMORY_KIB",name,mode,label,json.dumps(d),flush=True)
def check(p,n,count=1):
    assert len(p["mangas"])==count and p["mangas"][0]["title"]==title(n) and p["mangas"][0]["url"]==loc(n),p
def selection(filters):
    matches=[]
    for i,f in enumerate(filters):
        if f["type"]=="select" and GENRE in f.get("values",[]):
            matches.append({"position":i,"state":f["values"].index(GENRE)})
        if f["type"]=="group":
            for j,opt in enumerate(f["filters"]):
                if opt["name"]==GENRE:
                    assert opt["type"] in ("tristate","checkbox"),opt
                    matches.append({"position":i,"state":[{"position":j,"state":1 if opt["type"]=="tristate" else True}]})
    assert len(matches)==1,filters
    return matches
def cache_files():
    files=list(DATA.rglob("filters.json.zst"))
    assert {f.parent.name for f in files}=={"source_"+id for id in IDS} and len(files)==len(IDS)
    values={}
    for f in files:
        assert f.is_file() and not f.is_symlink() and f.stat().st_size<65536
        data=f.read_bytes();assert data.startswith(bytes.fromhex("28b52ffd"))
        values[f.parent.name]=(len(data),hashlib.sha256(data).hexdigest())
    return values
def mapped():
    maps=pathlib.Path(f"/proc/{proc.pid}/maps").read_text()
    rows=[line for line in maps.splitlines() if "zstd-kmp" in line]
    assert rows and all(line.split()[-1]==str(native) for line in rows),rows
    assert not list(DATA.rglob("zstd-kmp*"))
    print("PINNED_ZSTD_ACTUAL_NATIVE_MAP_NO_WRITABLE_EXEC_OK "+name,flush=True)
try:
    start_host("cold",0)
    installed=call("POST","/extensions/install",{"jar":base64.b64encode(jar).decode(),"sha256":DIGEST,"pkg":PKG,"versionCode":code})
    assert installed["pkg"]==PKG and installed["versionCode"]==int(code) and installed["versionName"]==version
    assert {src["id"] for src in installed["sources"]}==set(IDS) and len(installed["sources"])==len(IDS)
    assert all(src["baseUrl"]==base for src in installed["sources"])
    memory("installed")
    for SOURCE in IDS:
        root="/sources/"+SOURCE+"/"
        p1=call("POST",root+"popular",{"page":1});p2=call("POST",root+"popular",{"page":2})
        check(p1,1,40 if name=="atsumaru" else 1);check(p2,2)
        assert p1["hasNextPage"] and not p2["hasNextPage"]
        result=call("POST",root+"search",{"page":1,"query":"Fixture Second"})
        check(result,2);assert not result["hasNextPage"]
        print("PUBLISHER_EXACT_SOURCE_CATALOGUE_OK "+name+" "+SOURCE,flush=True)
        until=time.monotonic()+(6 if mode=="pinned" else 4)
        while True:
            filters=call("GET",root+"filters")["filters"]
            if GENRE in json.dumps(filters):break
            if time.monotonic()>=until:break
            time.sleep(0.15)
        if mode=="original":
            assert GENRE not in json.dumps(filters)
            assert any(f.get("type")=="header" and f.get("name")=="Tap 'Reset' to load filters" for f in filters),filters
            logs=hostlog.read_text(errors="replace")
            match=re.search(r"UnsatisfiedLinkError: /tmp/catalogue-lab/zstd-kmp[^\n]*failed to map segment from shared object",logs)
            assert match
            print("GENRE_ORIGINAL_NOEXEC_BLOCKED "+name+" "+SOURCE,flush=True)
            continue
        changes=selection(filters)
        f=call("POST",root+"search",{"page":1,"query":"","filters":changes})
        check(f,FILTERED);assert not f["hasNextPage"]
        print("GENRE_PINNED_FILTERED_RESULT_OK "+name+" "+SOURCE,flush=True)
    memory("after-genre")
    ordinary={"baetoon":{"/api/titles/search","/advanced-search"},"atsumaru":{"/api/home2/popular","/collections/manga/documents/search","/api/explore/availableFilters"},"mangabuddy":{"/titles/search","/genres"},"mangadna":{"/manga/page/1","/manga/page/2","/search","/"},"inkora":{"/manhwa/index/advanced-search","/manhwa/index/genres"},"mangago":{"/genre/all/1/","/genre/all/2/","/r/l_search","/genre/all/"}}
    allowed=ordinary[name].copy()
    if mode=="pinned":
        if name=="mangadna":allowed.add("/genre/fixture-genre/1")
        if name=="mangago":allowed.add("/genre/Fixture%20Genre/1")
        assert len(filtered_seen)==len(IDS)
        stored=cache_files()
        mapped()
        genre_count=len(genre_seen);assert genre_count>=len(IDS)
        print("GENRE_ZSTD_CACHE_SAVED",name,json.dumps(stored),flush=True)
        stop_host()
        reopening=True
        start_host("reopen",1)
        for SOURCE in IDS:
            root="/sources/"+SOURCE+"/"
            filters=call("GET",root+"filters")["filters"]
            changes=selection(filters)
            f=call("POST",root+"search",{"page":1,"query":"","filters":changes})
            check(f,FILTERED);assert not f["hasNextPage"]
            print("GENRE_PINNED_CACHE_REOPEN_FILTERED_OK "+name+" "+SOURCE,flush=True)
        mapped()
        assert len(genre_seen)==genre_count and len(filtered_seen)==2*len(IDS)
        assert cache_files()==stored
        memory("fresh-cache-reopen")
        assert set(seen)==allowed,seen
        print("GENRE_PINNED_ALL_OK "+name,flush=True)
    else:
        assert not filtered_seen and set(seen)==allowed,seen
        print("GENRE_ORIGINAL_BASELINE_OK "+name,flush=True)
except BaseException:
    if hostlog is not None and hostlog.exists():
        with hostlog.open("rb") as log:
            log.seek(max(0,hostlog.stat().st_size-8000));print("PUBLISHER_HOST_SAFE_DIAGNOSTIC",json.dumps(log.read(8000).decode(errors="replace")),flush=True)
    raise
finally:
    try:stop_host()
    finally:server.shutdown();server.server_close()

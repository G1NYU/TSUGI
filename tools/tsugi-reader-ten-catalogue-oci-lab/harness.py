"""Exactly one of ten explicitly reviewed publisher catalogue adapters against local original metadata only.
Run only in the inspected --network none, nonroot, readonly OCI container.
"""
import base64, errno, hashlib, http.client, io, json, os, pathlib, re, secrets, socket, struct, subprocess, threading, time, urllib.parse, zipfile, zlib
ROOT=pathlib.Path("/opt/fixture")
DATA=pathlib.Path("/tmp/catalogue-lab")
name=os.environ["LAB_SOURCE"]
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
jar=(CASE/"source.jar").read_bytes()
assert len(jar)==size and hashlib.sha256(jar).hexdigest()==DIGEST
subprocess.run([java,"-cp",str(ROOT),"VerifyJar",str(CASE/"source.jar"),str(classes)],env=clean_env,check=True,timeout=20)
# Only authored safe catalogue metadata. No chapter, cover/image, login, challenge or other response.
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import ssl
seen=[]
def title(n):return "Fixture First" if n==1 else ("Fixture Second" if n==2 else "Fixture Extra "+str(n))
def loc(n):
    if name in ("atsumaru","goda","inkora"):return "fixture-"+str(n)
    if name=="mangago":return "/read-manga/fixture-"+str(n)
    if name=="readcomicsonlinelol":return "/comic/fixture-"+str(n)
    if name=="mangakakalot":return "/manga/fixture-"+str(n)
    if name=="mangadna":return "/manga/fixture-"+str(n)
    if name=="flamecomics":return "/series/"+str(n)
    return "/fixture-"+str(n)
def cover(n):return "https://"+host+"/fixture-cover-"+str(n)+".png"  # Never served or fetched.
def atsu(n):return {"id":loc(n),"title":title(n),"largeImage":None,"posterMedium":None,"medium":"Comic"}
def comic(n):return {"slug":"fixture-"+str(n),"title":title(n),"cover":cover(n),"views":3-n}
def flame(n):return {"title":title(n),"altTitles":None,"description":None,"cover":"fixture.png","type":"Manga","tags":None,"author":None,"artist":None,"status":"ongoing","series_id":n,"last_edit":1,"popularityRank":n}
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
        # Optional dynamic genre metadata requested by the publisher's ordinary search path.
        if name=="mangadna" and path=="/":
            return self.output(200,'<a href="/genre/fixture-genre">Fixture Genre</a>',"text/html; charset=utf-8")
        if name=="atsumaru" and path=="/api/explore/availableFilters":
            return self.output(200,{"genres":[{"id":"fixture-genre","name":"Fixture Genre"}],"tags":[],"types":[],"statuses":[]})
        if name=="mangabuddy" and path=="/genres":
            return self.output(200,{"data":{"items":[{"name":"Fixture Genre","slug":"fixture-genre"}]}})
        if name=="inkora" and path=="/manhwa/index/genres":
            return self.output(200,{"genres":[{"name":"Fixture Genre","slug":"fixture-genre"}]})
        if name=="mangago" and path=="/genre/all/":
            return self.output(200,'<div id="genre_panel"><div class="genre_select_div" _id="Fixture Genre"></div></div>',"text/html; charset=utf-8")
        # Match only each source's normal catalogue routes; authored fixture metadata.
        if name=="atsumaru" and path=="/api/home2/popular":
            offset=int(q.get("offset",["0"])[0]);assert q.get("limit")==["40"]
            if offset==0:return self.output(200,{"items":[atsu(1)]+[atsu(n) for n in range(3,42)]})
            if offset==40:return self.output(200,{"items":[atsu(2)]})
        if name=="atsumaru" and path=="/collections/manga/documents/search":
            if q.get("q")==["Fixture Second"]:return self.output(200,{"page":1,"found":1,"hits":[{"document":atsu(2)}],"request_params":{"per_page":40}})
        if name=="mangabuddy" and path=="/titles/search":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0]
            n=2 if term=="Fixture Second" else page
            if n in (1,2):return self.output(200,{"data":{"items":[{"id":"fixture-id-"+str(n),"name":title(n),"cover":cover(n),"slug":"fixture-"+str(n)}],"pagination":{"has_next":page==1 and not term}}})
        if name=="mangadna" and path in ("/manga/page/1","/manga/page/2","/search"):
            n=2 if path.endswith("/2") or q.get("q")==["Fixture Second"] else 1
            next_link='<ul id="blog-pager"><li class="next"><a href="/manga/page/2">Next</a></li></ul>' if n==1 else ""
            return self.output(200,f'<div class="page-item"><h3><a href="{loc(n)}">{title(n)}</a></h3><img src="{cover(n)}"></div>{next_link}',"text/html; charset=utf-8")
        if name=="kuramanga" and path=="/":
            page=int(q.get("page",["1"])[0])
            next_link='<a data-lu-next href="/?page=2">Next</a>' if page==1 else ""
            return self.output(200,f'<section><h2>Popular</h2><a class="sp-card" href="{loc(1)}"><div class="sp-cap"><h3>{title(1)}</h3></div><img src="{cover(1)}"></a></section><div class="update-list"><div class="update-row"><a class="update-series-link" href="{loc(page)}">{title(page)}</a><img src="{cover(page)}"></div></div>{next_link}',"text/html; charset=utf-8")
        if name=="kuramanga" and path=="/search":
            if q.get("name")==["Fixture Second"]:return self.output(200,{"data":[{"title":title(2),"thumb":cover(2),"normalized_title":"fixture-2"}],"total":1})
        if name=="flamecomics" and path=="/":
            return self.output(200,'<html><script id="__NEXT_DATA__" type="application/json">{"buildId":"fixture-build"}</script></html>',"text/html; charset=utf-8")
        if name=="flamecomics" and path=="/_next/data/fixture-build/browse.json":
            return self.output(200,{"pageProps":{"series":[flame(1),flame(2)]}})
        if name=="flamecomics" and path=="/_next/data/fixture-build/latest.json":
            return self.output(200,{"pageProps":{"allSeries":[flame(2)]}})
        if name=="goda" and (path in ("/hots/page/1","/hots/page/2","/s/Fixture Second","/s/Fixture%20Second")):
            n=1 if path=="/hots/page/1" else 2
            next_link='<a aria-label="NEXT"><button>Next</button></a>' if n==1 else ""
            return self.output(200,f'<div class="container"><div class="cardlist"><div class="pb-2"><a href="/manga/{loc(n)}/"><h3>{title(n)}</h3><img src="{cover(n)}"></a></div></div></div>{next_link}',"text/html; charset=utf-8")
        if name=="inkora" and path=="/manhwa/index/advanced-search":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0];n=2 if term=="Fixture Second" else page
            if n in (1,2):return self.output(200,{"results":[{"id":loc(n),"title":title(n),"image":None}],"hasNextPage":n==1})
        if name=="mangago" and path in ("/genre/all/1/","/genre/all/2/","/r/l_search"):
            n=1 if path=="/genre/all/1/" else 2
            next_link='<ul><li class="current">1</li><li><a href="/genre/all/2/">Next</a></li></ul>' if n==1 else ""
            return self.output(200,f'<ul class="pic_list"><li><a class="thm-effect" href="{loc(n)}" title="{title(n)}"><img src="{cover(n)}"></a></li></ul>{next_link}',"text/html; charset=utf-8")
        if name=="mangakakalot" and path in ("/manga-list/hot-manga","/search"):
            page=int(q.get("page",["1"])[0]);n=2 if path=="/search" and q.get("q")==["Fixture Second"] else page
            next_link='<nav aria-label="Pagination"><a aria-label="Next" href="/manga-list/hot-manga?page=2">Next</a></nav>' if n==1 else ""
            return self.output(200,f'<div class="grid"><div class="group"><h3><a href="{loc(n)}">{title(n)}</a></h3><img src="{cover(n)}"></div></div>{next_link}',"text/html; charset=utf-8")
        if name=="readcomicsonlinelol" and path=="/comics":
            payload=json.dumps({"comics":[comic(1),comic(2)]})
            script="self.__next_f.push("+json.dumps([1,"0:"+payload+"\n"])+")"
            return self.output(200,'<html><script>'+script+'</script></html>',"text/html; charset=utf-8")
        if name=="readcomicsonlinelol" and path=="/api/comics/browse":
            offset=int(q.get("offset",["0"])[0]);assert q.get("limit")==["20"]
            if offset in (0,20):return self.output(200,{"comics":[comic(1 if offset==0 else 2)],"hasMore":offset==0})
        return self.output(404,{"error":"only authored catalogue"})
server=ThreadingHTTPServer(("127.0.0.1",443),Fixture)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CASE/"fixture.pem",CASE/"fixture.key")
server.socket=ctx.wrap_socket(server.socket,server_side=True)
threading.Thread(target=server.serve_forever,daemon=True).start()
token=secrets.token_hex(20)
env=clean_env|{"MANGO_HOST_TOKEN":token,"MANGO_HOST_PORT":"0","MANGO_HOST_DATA":str(DATA),"MANGO_HOST_WATCH_STDIN":"1","MANGO_HOST_WEBVIEW":"0","MANGO_HOST_IDLE_SECONDS":"0","MANGO_HOST_CALL_TIMEOUT_SECONDS":"8","MANGO_RUNTIME_VERSION":"2.4.2373"}
hostlog=DATA/"host.log"
out=hostlog.open("wb")
cp=":".join(str(ROOT/"host"/n) for n in ("mango-host.jar","runtime.jar","bcprov.jar"))
proc=subprocess.Popen([java,"-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1","-Djava.awt.headless=true",f"-Duser.home={DATA}",f"-Djava.io.tmpdir={DATA}",f"-Djavax.net.ssl.trustStore={CASE}/fixture.p12","-Djavax.net.ssl.trustStoreType=PKCS12","-Djavax.net.ssl.trustStorePassword=fixture-only","-cp",cp,"mango.host.MainKt"],stdin=subprocess.PIPE,stdout=out,stderr=subprocess.STDOUT,env=env)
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
        return data if r.getheader("Content-Type","").startswith("image/") else json.loads(data)
    finally:conn.close()
try:
    deadline=time.monotonic()+35
    while time.monotonic()<deadline and proc.poll() is None:
        assert hostlog.stat().st_size<=512*1024
        m=re.search(r"^MANGO_HOST_READY port=(\d+) protocol=7$",hostlog.read_text(errors="replace"),re.M)
        if m:port=int(m[1]);break
        time.sleep(0.05)
    else:raise AssertionError("host startup failed")
    assert call("GET","/health",authenticated=False,expect=401) is not None
    h=call("GET","/health");assert h["protocol"]==7 and h["installedExtensions"]==0
    installed=call("POST","/extensions/install",{"jar":base64.b64encode(jar).decode(),"sha256":DIGEST,"pkg":PKG,"versionCode":code})
    assert installed["pkg"]==PKG and installed["versionCode"]==int(code) and installed["versionName"]==version
    assert {src["id"] for src in installed["sources"]}==set(IDS) and len(installed["sources"])==len(IDS)
    assert all(src["baseUrl"]==base for src in installed["sources"])
    print("PUBLISHER_EXACT_FACTORY_OK "+name,flush=True)
    def check(p,n,count=1):
        assert len(p["mangas"])==count and p["mangas"][0]["title"]==title(n) and p["mangas"][0]["url"]==loc(n),p
    for SOURCE in IDS:
        root="/sources/"+SOURCE+"/"
        p1=call("POST",root+"popular",{"page":1})
        if name=="flamecomics":
            check(p1,1,2);assert not p1["hasNextPage"]
            check(call("POST",root+"latest",{"page":1}),2)
        elif name=="readcomicsonlinelol":
            check(p1,1,2);assert not p1["hasNextPage"]
            l1=call("POST",root+"latest",{"page":1});l2=call("POST",root+"latest",{"page":2})
            check(l1,1);check(l2,2);assert l1["hasNextPage"] and not l2["hasNextPage"]
        elif name=="kuramanga":
            check(p1,1);assert not p1["hasNextPage"]
            l1=call("POST",root+"latest",{"page":1});l2=call("POST",root+"latest",{"page":2})
            check(l1,1);check(l2,2);assert l1["hasNextPage"] and not l2["hasNextPage"]
        else:
            check(p1,1,40 if name=="atsumaru" else 1)
            p2=call("POST",root+"popular",{"page":2})
            check(p2,2);assert p1["hasNextPage"] and not p2["hasNextPage"]
        result=call("POST",root+"search",{"page":1,"query":"Fixture Second"})
        check(result,2);assert not result["hasNextPage"]
        print("PUBLISHER_EXACT_SOURCE_CATALOGUE_OK "+name+" "+SOURCE,flush=True)
        if name in ("mangadna","atsumaru","mangabuddy","inkora","mangago"):
            until=time.monotonic()+4
            while True:
                filters=call("GET",root+"filters")["filters"]
                if "Fixture Genre" in json.dumps(filters):
                    print("PUBLISHER_AUTHORED_DYNAMIC_GENRE_OK "+name+" "+SOURCE,flush=True)
                    break
                if time.monotonic()>=until:
                    assert any(f.get("type")=="header" and f.get("name")=="Tap 'Reset' to load filters" for f in filters),filters
                    assert hostlog.stat().st_size<=512*1024
                    logs=hostlog.read_text(errors="replace")
                    match=re.search(r"UnsatisfiedLinkError: /tmp/catalogue-lab/zstd-kmp[^\n]*failed to map segment from shared object",logs)
                    assert match,("unexplained dynamic genre failure",filters)
                    print("PUBLISHER_AUTHORED_DYNAMIC_GENRE_BLOCKED_NOEXEC "+name+" "+SOURCE,flush=True)
                    print("PUBLISHER_EXACT_DYNAMIC_GENRE_FAILURE "+json.dumps(match.group(0)),flush=True)
                    break
                time.sleep(0.15)

    allowed={"atsumaru":{"/api/home2/popular","/collections/manga/documents/search","/api/explore/availableFilters"},"mangabuddy":{"/titles/search","/genres"},"mangadna":{"/manga/page/1","/manga/page/2","/search","/"},"kuramanga":{"/","/search"},"flamecomics":{"/","/_next/data/fixture-build/browse.json","/_next/data/fixture-build/latest.json"},"goda":{"/hots/page/1","/hots/page/2","/s/Fixture%20Second"},"inkora":{"/manhwa/index/advanced-search","/manhwa/index/genres"},"mangago":{"/genre/all/1/","/genre/all/2/","/r/l_search","/genre/all/"},"mangakakalot":{"/manga-list/hot-manga","/search"},"readcomicsonlinelol":{"/comics","/api/comics/browse"}}
    assert set(seen)==allowed[name],seen
    print("PUBLISHER_SYNTHETIC_CATALOGUE_PAGINATION_SEARCH_OK "+name,flush=True)
except BaseException:
    with hostlog.open("rb") as log:
        log.seek(max(0,hostlog.stat().st_size-8000));print("PUBLISHER_HOST_SAFE_DIAGNOSTIC",json.dumps(log.read(8000).decode(errors="replace")),flush=True)
    raise
finally:
    proc.stdin.close()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
    server.shutdown();server.server_close();out.close()

"""Exactly one of four explicitly reviewed publisher catalogue adapters against local original metadata only.
Run only in the inspected --network none, nonroot, readonly OCI container.
"""
import base64, errno, hashlib, http.client, io, json, os, pathlib, re, secrets, socket, struct, subprocess, threading, time, urllib.parse, zipfile, zlib
ROOT=pathlib.Path("/opt/fixture")
DATA=pathlib.Path("/tmp/catalogue-lab")
name=os.environ["LAB_SOURCE"]
rows={row[0]:row for row in json.loads((ROOT/"sources.json").read_text())}
name,host,SOURCE,version,code,entries,classes,size,DIGEST,tag,warning=rows[name]
PKG="eu.kanade.tachiyomi.extension.en."+name
CASE=ROOT/name
base="https://"+host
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
filtered_seen=[]
def title(n):return "Fixture First" if n==1 else "Fixture Second"
def loc(n):
    if name in ("webnex","baetoon"):return "fixture-"+str(n)
    if name=="weebcentral":return "/series/fixture-"+str(n)+"/fixture-title-"+str(n)
    return "/manga/fixture-"+str(n)
def cover(n):return base+"/fixture-cover-"+str(n)+".png"  # Never served or fetched.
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
        # Match only the source's ordinary catalogue route with original fixture records.
        if name=="baetoon" and path=="/advanced-search":
            return self.output(200,'0:{"initialGenres":["Fixture"]}\n',"text/x-component")
        if name=="baetoon" and path=="/api/titles/search":
            page=int(q.get("page",["1"])[0]);term=q.get("text",[""])[0].lower();tag=q.get("tag",[""])[0]
            if tag=="Fixture":filtered_seen.append(tag)
            n=2 if term=="fixture second" or tag=="Fixture" else page
            if n not in (1,2):return self.output(404,{})
            return self.output(200,{"data":[{"id":loc(n),"title":title(n),"coverNormal":cover(n),"author":"Fixture Author","tags":["Fixture"],"status":"ongoing"}],"pagination":{"page":page,"totalPages":page if term or tag else 2}})
        if name=="webnex" and path=="/browse":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0].lower()
            n=2 if term=="fixture second" else page
            if n not in (1,2):return self.output(404,{})
            next_link='<a aria-label="Next page" href="/browse?page=2">Next</a>' if page==1 and not term else ""
            body=f'<!doctype html><html><head><link rel="stylesheet" href="/_next/fixture.css"></head><body><ul><li class="card-item"><a class="card-link" href="/manga/{loc(n)}"><span class="card-title">{title(n)}</span><img class="cover-img" src="{cover(n)}"></a></li></ul>{next_link}</body></html>'
            return self.output(200,body,"text/html; charset=utf-8")
        if name=="weebcentral" and path=="/search/data":
            page=int(q.get("offset",["0"])[0])//32+1;term=q.get("text",[""])[0].lower()
            n=2 if term=="fixture second" else page
            if n not in (1,2):return self.output(404,{})
            next_button="<button>Next</button>" if page==1 and not term else ""
            body=f'<article><section><a href="{loc(n)}"><picture><source srcset="{cover(n)}"></picture><div>{title(n)}</div></a></section></article>{next_button}'
            return self.output(200,body,"text/html; charset=utf-8")
        if name=="mangarawclub" and path=="/browse-comics/data/":
            page=int(q.get("page",["1"])[0]);term=q.get("q",[""])[0].lower()
            n=2 if term=="fixture second" else page
            if n not in (1,2):return self.output(404,{})
            body=f'<div class="comic-card"><div class="comic-card__title"><a href="{loc(n)}">{title(n)}</a></div><div class="comic-card__cover"><img src="{cover(n)}"></div></div>'
            return self.output(200,{"results_html":body,"page":page,"num_pages":page if term else 2})
        if name=="mangarawclub" and path=="/search/":
            term=q.get("search",[""])[0].lower()
            if term!="fixture second":return self.output(404,{})
            return self.output(200,f'<div class="novel-item"><a href="{loc(2)}"><span class="novel-title">{title(2)}</span><span class="novel-cover"><img src="{cover(2)}"></span></a></div>',"text/html; charset=utf-8")
        return self.output(404,{"error":"only authored catalogue"})
server=ThreadingHTTPServer(("127.0.0.1",443),Fixture)
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CASE/"fixture.pem",CASE/"fixture.key")
server.socket=ctx.wrap_socket(server.socket,server_side=True)
threading.Thread(target=server.serve_forever,daemon=True).start()
if name=="mangarawclub":
    settings=DATA/"settings";settings.mkdir()
    (settings/f"source_{SOURCE}.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">\n<properties><entry key="pref_hide_nsfw">true</entry></properties>')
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
    assert len(installed["sources"])==1 and installed["sources"][0]["id"]==SOURCE and installed["sources"][0]["baseUrl"]==base
    print("PUBLISHER_EXACT_FACTORY_OK "+name,flush=True)
    root="/sources/"+SOURCE+"/"
    p1=call("POST",root+"popular",{"page":1});p2=call("POST",root+"popular",{"page":2})
    assert p1["hasNextPage"] and not p2["hasNextPage"]
    for n,p in enumerate((p1,p2),1):
        assert len(p["mangas"])==1 and p["mangas"][0]["title"]==title(n) and p["mangas"][0]["url"]==loc(n)
    result=call("POST",root+"search",{"page":1,"query":"Fixture Second"})
    assert len(result["mangas"])==1 and result["mangas"][0]["title"]==title(2) and result["mangas"][0]["url"]==loc(2) and not result["hasNextPage"]
    if name=="baetoon":
        assert seen.count("/api/titles/search")==3 and set(seen)<= {"/api/titles/search","/advanced-search"},seen
    else:
        assert len(seen)==3,seen
    print("PUBLISHER_SYNTHETIC_CATALOGUE_PAGINATION_SEARCH_OK "+name,flush=True)
    if name=="baetoon":
        # The optional dynamic filter relies on an asynchronous zstd cache. Do not
        # relax noexec to accommodate upstream's native temp extraction.
        until=time.monotonic()+6
        while True:
            filters=call("GET",root+"filters")["filters"]
            genre=[(i,f) for i,f in enumerate(filters) if f["name"]=="Genre"]
            if genre or time.monotonic()>=until:break
            time.sleep(0.15)
        if genre:
            assert len(genre)==1 and genre[0][1]["type"]=="select" and genre[0][1]["values"]==["All Genres","Fixture"],filters
            filtered=call("POST",root+"search",{"page":1,"query":"","filters":[{"position":genre[0][0],"state":1}]})
            assert filtered["mangas"]==p2["mangas"] and not filtered["hasNextPage"] and filtered_seen==["Fixture"]
            assert seen.count("/api/titles/search")==4
            print("PUBLISHER_SYNTHETIC_DYNAMIC_GENRE_OK "+name,flush=True)
        else:
            assert [f["name"] for f in filters]==["Sort by","Author","Keyword","","Tap 'Reset' to load filters"],filters
            assert seen.count("/api/titles/search")==3 and not filtered_seen
            assert hostlog.stat().st_size<=512*1024
            logs=hostlog.read_text(errors="replace")
            match=re.search(r"UnsatisfiedLinkError: /tmp/catalogue-lab/zstd-kmp[^\n]*failed to map segment from shared object",logs)
            assert match,("unexplained dynamic genre failure",filters)
            print("PUBLISHER_SYNTHETIC_DYNAMIC_GENRE_BLOCKED_NOEXEC "+name,flush=True)
            print("PUBLISHER_EXACT_DYNAMIC_GENRE_FAILURE "+json.dumps(match.group(0)),flush=True)
        assert seen.count("/advanced-search")>=1 and set(seen)=={"/api/titles/search","/advanced-search"},seen
except BaseException:
    with hostlog.open("rb") as log:
        log.seek(max(0,hostlog.stat().st_size-8000));print("PUBLISHER_HOST_SAFE_DIAGNOSTIC",json.dumps(log.read(8000).decode(errors="replace")),flush=True)
    raise
finally:
    proc.stdin.close()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
    server.shutdown();server.server_close();out.close()

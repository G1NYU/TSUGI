"""One explicitly reviewed public Komga extension against locally authored data only.
Run only in the inspected --network none, nonroot, readonly OCI container.
"""
import base64, errno, hashlib, http.client, io, json, os, pathlib, re, secrets, socket, struct, subprocess, threading, time, urllib.parse, zipfile, zlib
ROOT=pathlib.Path("/opt/fixture")
DATA=pathlib.Path("/tmp/komga-lab")
PKG="eu.kanade.tachiyomi.extension.all.komga"
SOURCE="4508733312114627536"
IDS={SOURCE,"8074481155021144106","5132811728275817394"}
DIGEST="d5818dc3b545d5758cd520922e70d4a170930951a54370c7babe60293cf70ff8"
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
print("KOMGA_OCI_IN_CONTAINER_ISOLATION_OK",flush=True)
DATA.mkdir(mode=0o700)
os.chdir(DATA)
java=str(ROOT/"jre/bin/java")
clean_env={"PATH":str(ROOT/"jre/bin"),"HOME":str(DATA),"TMPDIR":str(DATA),"LANG":"C.UTF-8"}
jar=(ROOT/"komga.jar").read_bytes()
assert len(jar)==303832 and hashlib.sha256(jar).hexdigest()==DIGEST
subprocess.run([java,"-cp",str(ROOT),"VerifyJar",str(ROOT/"komga.jar")],env=clean_env,check=True,timeout=20)
# The fixture is a locally authored CBZ containing two distinct tiny PNG pages.
def png(rgb):
    def chunk(tag,body):
        return struct.pack(">I",len(body))+tag+body+struct.pack(">I",zlib.crc32(tag+body)&0xffffffff)
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",2,1,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(b"\x00"+rgb*2))+chunk(b"IEND",b"")
with zipfile.ZipFile(DATA/"authored.cbz","w",zipfile.ZIP_DEFLATED) as z:
    z.writestr("001.png",png(bytes([20,70,100])));z.writestr("002.png",png(bytes([100,70,20])))
with zipfile.ZipFile(DATA/"authored.cbz") as z:
    PAGES=[z.read("001.png"),z.read("002.png")]
DATE="2025-01-01T00:00:00Z"
def series(n):
    title="Fixture First" if n==1 else "Fixture Second"
    metadata={"status":"ONGOING","created":DATE,"lastModified":DATE,"title":title,"titleSort":title,"summary":"Original synthetic title","summaryLock":False,"readingDirection":"LEFT_TO_RIGHT","readingDirectionLock":False,"publisher":"Fixture","publisherLock":False,"ageRating":None,"ageRatingLock":False,"language":"en","languageLock":False,"genres":["Fixture"],"genresLock":False,"tags":[],"tagsLock":False}
    return {"id":f"s{n}","libraryId":"fixture-library","name":title,"created":DATE,"lastModified":DATE,"fileLastModified":DATE,"booksCount":2,"metadata":metadata,"booksMetadata":{"authors":[{"name":"Fixture Writer","role":"writer"}],"tags":[],"releaseDate":"2025-01-01","summary":"Original fixture","summaryNumber":"1","created":DATE,"lastModified":DATE}}
def book(series_id,letter):
    title="Fixture Edition "+letter
    metadata={"title":title,"titleLock":False,"summary":"Original fixture","summaryLock":False,"number":"1","numberLock":False,"numberSort":1.0,"numberSortLock":False,"releaseDate":"2025-01-01","releaseDateLock":False,"authors":[{"name":"Fixture Translator "+letter,"role":"translator"}],"authorsLock":False,"tags":[],"tagsLock":False}
    return {"id":series_id+"-"+letter,"seriesId":series_id,"seriesTitle":"Fixture First" if series_id=="s1" else "Fixture Second","name":title,"number":1.0,"created":DATE,"lastModified":DATE,"fileLastModified":DATE,"sizeBytes":len(PAGES[0])+len(PAGES[1]),"size":"fixture","media":{"status":"READY","mediaType":"application/zip","pagesCount":2},"metadata":metadata}
def wrapper(rows,page=0,total=None):
    total=len(rows) if total is None else total
    return {"content":rows,"empty":not rows,"first":page==0,"last":page+1>=total,"number":page,"numberOfElements":len(rows),"size":1,"totalElements":total,"totalPages":total}
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
seen=[]
class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def output(self,status,body,mime="application/json"):
        if not isinstance(body,bytes):body=json.dumps(body).encode()
        self.send_response(status);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
    def route(self):
        parts=urllib.parse.urlsplit(self.path);q=urllib.parse.parse_qs(parts.query);p=parts.path
        if self.headers.get("X-API-Key")!="fixture-local-throwaway":return self.output(401,{"error":"fixture auth"})
        seen.append((self.command,p))
        if self.command=="POST" and p=="/api/v1/series/list":
            size=int(self.headers.get("Content-Length","0"));assert 0<size<=65536
            body=json.loads(self.rfile.read(size));page=int(q["page"][0]);term=(body.get("fullTextSearch") or "").lower()
            if term=="fixture second":return self.output(200,wrapper([series(2)]))
            if term:return self.output(200,wrapper([]))
            return self.output(200,wrapper([series(page+1)],page,2)) if page in (0,1) else self.output(404,{})
        if self.command!="GET":return self.output(404,{})
        m=re.fullmatch(r"/api/v1/series/(s[12])",p)
        if m:return self.output(200,series(int(m[1][-1])))
        m=re.fullmatch(r"/api/v1/series/(s[12])/books",p)
        if m:return self.output(200,wrapper([book(m[1],"A"),book(m[1],"B")]))
        m=re.fullmatch(r"/api/v1/books/(s[12]-[AB])/pages",p)
        if m:return self.output(200,[{"number":i+1,"fileName":f"{i+1:03}.png","mediaType":"image/png"} for i in range(2)])
        m=re.fullmatch(r"/api/v1/books/(s[12]-[AB])/pages/([12])",p)
        if m:return self.output(200,PAGES[int(m[2])-1],"image/png")
        if p=="/api/v1/libraries":return self.output(200,[{"id":"fixture-library","name":"Fixture Library"}])
        if p=="/api/v1/collections":return self.output(200,wrapper([]))
        if p in ("/api/v1/genres","/api/v1/tags","/api/v1/publishers","/api/v1/authors"):return self.output(200,[])
        return self.output(404,{"error":"unknown fixture route"})
    def do_GET(self):self.route()
    def do_POST(self):self.route()
server=ThreadingHTTPServer(("127.0.0.1",0),Fixture)
threading.Thread(target=server.serve_forever,daemon=True).start()
base=f"http://127.0.0.1:{server.server_port}"
# Exact isolated Suwayomi JavaSharedPreferences format, no user settings and no real key.
settings=DATA/"settings";settings.mkdir()
(settings/f"source_{SOURCE}.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">\n<properties><entry key="Address">{base}</entry><entry key="API key">fixture-local-throwaway</entry></properties>')
token=secrets.token_hex(20)
env=clean_env|{"MANGO_HOST_TOKEN":token,"MANGO_HOST_PORT":"0","MANGO_HOST_DATA":str(DATA),"MANGO_HOST_WATCH_STDIN":"1","MANGO_HOST_WEBVIEW":"0","MANGO_HOST_IDLE_SECONDS":"0","MANGO_HOST_CALL_TIMEOUT_SECONDS":"8","MANGO_RUNTIME_VERSION":"2.4.2373"}
hostlog=DATA/"host.log"
out=hostlog.open("wb")
cp=":".join(str(ROOT/"host"/n) for n in ("mango-host.jar","runtime.jar","bcprov.jar"))
proc=subprocess.Popen([java,"-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1","-Djava.awt.headless=true",f"-Duser.home={DATA}",f"-Djava.io.tmpdir={DATA}","-cp",cp,"mango.host.MainKt"],stdin=subprocess.PIPE,stdout=out,stderr=subprocess.STDOUT,env=env)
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
    installed=call("POST","/extensions/install",{"jar":base64.b64encode(jar).decode(),"sha256":DIGEST,"pkg":PKG,"versionCode":"106078"})
    assert installed["pkg"]==PKG and installed["versionCode"]==106078 and installed["versionName"]=="1.6.78"
    assert {s["id"] for s in installed["sources"]}==IDS and len(installed["sources"])==3
    assert next(s for s in installed["sources"] if s["id"]==SOURCE)["baseUrl"]==base
    print("KOMGA_FACTORY_EXACT_PUBLISHER_OK",flush=True)
    root="/sources/"+SOURCE+"/"
    p1=call("POST",root+"popular",{"page":1});p2=call("POST",root+"popular",{"page":2})
    assert p1["hasNextPage"] and not p2["hasNextPage"]
    assert p1["mangas"][0]["title"]=="Fixture First" and p2["mangas"][0]["title"]=="Fixture Second"
    assert p1["mangas"][0]["url"]==base+"/api/v1/series/s1"
    result=call("POST",root+"search",{"page":1,"query":"fixture second"})
    assert len(result["mangas"])==1 and result["mangas"][0]["url"]==base+"/api/v1/series/s2"
    print("KOMGA_CATALOGUE_PAGINATION_SEARCH_OK",flush=True)
    detail=call("POST",root+"manga",{"manga":p1["mangas"][0],"fetchDetails":True,"fetchChapters":True})
    assert detail["manga"]["url"]==p1["mangas"][0]["url"]
    chapters=detail["chapters"];assert len(chapters)==2 and {c["url"] for c in chapters}=={base+"/api/v1/books/s1-A",base+"/api/v1/books/s1-B"}
    for c in chapters:
        assert c["chapterNumber"]==1.0 and c["scanlator"]=="Fixture Translator "+c["url"][-1] and c["dateUpload"]>0
    pages=call("POST",root+"pages",{"chapter":chapters[0]})["pages"]
    assert len(pages)==2 and [p["index"] for p in pages]==[1,2]
    for i,p in enumerate(pages):
        assert p["imageUrl"]==chapters[0]["url"]+"/pages/"+str(i+1)
        assert call("POST",root+"image",{"page":p})==PAGES[i]
    print("KOMGA_CHAPTER_DUPLICATE_SCANLATION_TWO_LOCAL_PAGES_OK",flush=True)
    assert ("POST","/api/v1/series/list") in seen and ("GET","/api/v1/series/s1/books") in seen
    print("KOMGA_ACTUAL_ISOLATED_PUBLISHER_ABI_OK",flush=True)
except BaseException:
    with hostlog.open("rb") as log:
        log.seek(max(0,hostlog.stat().st_size-8000));print("KOMGA_HOST_SAFE_DIAGNOSTIC",json.dumps(log.read(8000).decode(errors="replace")),flush=True)
    raise
finally:
    proc.stdin.close()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
    server.shutdown();server.server_close();out.close()

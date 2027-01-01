"""Private authored-only Scancore host integration spike; no production activation.
The only extension is the same-run upstream signed test fixture, and every
source response originates from the local authored fixture. Native host image
output is restricted to freshly generated private targets; no renderer URLs.
"""
import base64, ctypes, hashlib, http.server, json, msvcrt, os, pathlib, queue, re, secrets, stat, struct, subprocess, sys, tempfile, threading, time, urllib.parse, zlib
ROOT=pathlib.Path(__file__).resolve().parent
PKG="com.tsugi.fixture.scancore"
TITLE="Fixture One"
PIN="source-derived-windows-runtime-21-5c6eddfbfeea62a72e213947bfd0a19dcb8ba8119d64e03575a5802498f09277"
def sha(b):return hashlib.sha256(b).hexdigest()
PSHA=[sha((ROOT/f"original-slot-{i}.png").read_bytes()) for i in range(3)]
COVER=(ROOT/"cover.png").read_bytes()
PNG=[(ROOT/f"original-slot-{i}.png").read_bytes() for i in range(3)]
def require(x,msg): 
    if not x: raise RuntimeError(msg)
def dump(v):return json.dumps(v,separators=(",",":"),ensure_ascii=True)
def identity(*parts): return sha(dump(parts).encode())
class PhaseTrace:
    """Fixed failure-only evidence; never record guest data or exception text."""
    def __init__(self,source,name):
        self.file=None;self.count=0
        try:self.file=(source/"worker-evidence"/name).open("xb",buffering=0)
        except OSError:pass
    def mark(self,label):
        if self.file is None or self.count>=192:return
        try:self.file.write((label+"\n").encode("ascii"));self.count+=1
        except (OSError,UnicodeError):
            try:self.file.close()
            except OSError:pass
            self.file=None
TRACE=None
RPC=None
WIRE=None
def phase(label):
    if TRACE is not None:TRACE.mark(label)
def rpc(label):
    if RPC is not None:RPC.mark(label)
def wire(label):
    if WIRE is not None:WIRE.mark(label)
def observed_exit(source,name,value):
    if type(value) is not int or not -(2**31)<=value<=2**32-1:return
    try:
        with (source/"worker-evidence"/name).open("xb") as f:f.write((str(value)+"\n").encode("ascii"))
    except OSError:pass
def classify_load_error(reply,expected_id):
    """Classify only the exact published LOAD error envelope; never emit text."""
    if type(reply) is not dict or set(reply)!={"id","error"} or type(reply["id"]) is not int or reply["id"]!=expected_id:return None
    error=reply["error"]
    if type(error) is not dict or set(error)!={"message","status"}:return None
    code=error["status"];msg=error["message"]
    if type(code) is not int or code not in {400,403,404,422,426,500,501,502,504} or type(msg) is not str or not 1<=len(msg)<=4096:return None
    category={
        (404,"The extension's file is missing. Install it again."):"package-missing",
        (403,"The extension is signed with a key SCANCORE did not trust."):"signer-untrusted",
        (403,"The extension is not signed."):"unsigned-package",
        (422,"The extension has no manifest."):"manifest-missing",
        (422,"The extension does not say which sources it has."):"source-missing",
        (500,"The extension could not be saved."):"conversion-save",
        (422,"The extension could not be converted to run on this computer."):"conversion-failed",
        (500,"The converted extension could not be saved."):"conversion-save",
        (400,"The request has no pkg."):"request-shape",
        (400,"The request has no apk."):"request-shape",
        (400,"The host could not read a request."):"request-shape",
        (504,"The site took too long to respond."):"timeout",
        (403,"Access check unavailable"):"access-check-unavailable",
        (502,"Worker network unavailable"):"network-unavailable",
        (502,"Worker transport refused"):"io-error",
        (500,"Worker operation failed"):"runtime-error",
        (501,"Worker operation unavailable"):"unsupported-operation",
    }.get((code,msg))
    if category is None:
        # Match only upstream template framing, and never retain interpolated values.
        if code==403 and msg.startswith("The extension's signature does not check out (") and msg.endswith(")."):category="signature-check"
        elif code==403 and msg.startswith("The extension has a file that is not signed (") and msg.endswith(")."):category="unsigned-entry"
        elif code==426 and msg.startswith("This extension uses lib ") and msg.endswith(", which this SCANCORE does not run."):category="library-version"
        elif code==422 and msg.startswith("The extension's class ") and msg.endswith(" is not a source."):category="source-type"
        elif code==502 and msg.startswith("Could not reach the site (") and msg.endswith(")."):category="io-error"
        elif code==500 and msg.startswith("The extension failed: "):category="runtime-error"
        elif code==501:category="unsupported-operation"
        else:category="other-load-error"
    return code,category
def record_load_error(source,proxy_pid,reply,expected_id):
    answer=classify_load_error(reply,expected_id)
    if answer is None:return
    code,category=answer
    try:
        # Pinned standard parent, fixed private location, create once. No payload.
        with (source/"worker-evidence"/"load-error.txt").open("xb") as f:f.write((str(code)+":"+category+"\n").encode("ascii"))
        if type(proxy_pid) is int and 0<proxy_pid<=2**32-1:
            with (source/"worker-evidence"/"load-proxy-pid.txt").open("xb") as f:f.write((str(proxy_pid)+"\n").encode("ascii"))
    except OSError:pass
class Fixture(http.server.BaseHTTPRequestHandler):
    replies={
      "/search":{"items":[{"url":"/series/1","title":TITLE,"cover":"/img/cover.png"}],"next":"false"},
      "/popular":{"items":[{"url":"/series/1","title":TITLE,"cover":"/img/cover.png"}],"next":"false"},
      "/series/1":{"title":TITLE,"author":"Original author","description":"An authored fixture.","genres":["Adventure"]},
      "/series/1/chapters":{"chapters":[{"url":"/chapter/2","name":"Chapter 2","number":2,"date":"2026-01-15"}]},
      "/chapter/2/pages":{"pages":[{"page":"/page/0","image":"/img/0.png"},{"page":"/page/1"},{"page":"/page/2","image":"/img/2.png"}]},
      "/page/1":{"image":"/img/1.png"},
    }
    def log_message(self,*a):pass
    def do_GET(self):
        path=self.path.split('?')[0]; client=self.headers.get("X-Test-Source")=="1"
        body=None; mime="application/json"
        if client:
            if path in self.replies:body=dump(self.replies[path]).encode()
            elif path=="/img/cover.png":body=COVER;mime="image/png"
            elif path in [f"/img/{i}.png" for i in range(3)]:body=PNG[int(path[5])];mime="image/png"
        self.server.requests.append((path,client,self.headers.get("X-Test-Chapter"),404 if body is None else 200))
        if body is None:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type",mime);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
class Host:
    def __init__(self,source,artifact,work,base):
        self.source=source;self.work=work;self.base=base;self.callbacks=[];self.next_ask=1;self.generation=secrets.token_hex(16);self.path=artifact.resolve();self.signer='8717deba63bc51da2a8a5017d8417723ec300815c3a2a17fe52b3e6899b31814'
        require(re.fullmatch(r"[a-f0-9]{64}",self.signer),"signer")
        require(artifact.name in ["testext.apk","testext.jar"] and artifact.is_file(),"exact fixture name")
        require(artifact.stat().st_size<=8*1024*1024,"fixture package cap")
        self.digest=sha(artifact.read_bytes());require(self.digest=='f028755cf2978da0ed92565e23412e235bc06cccbd0e721717c3e49d7bafcb2c','exact signed authored fixture'); self.seq=0;self.queue=queue.Queue(maxsize=16);self.stderr=work/'host-stderr.log'
        # No SCANCORE_HOST_TEST_LOOPBACK mapping or other network-policy changes.
        # The exact authored extension receives only a private literal loopback URL.
        env={k:v for k,v in os.environ.items() if k.upper() in {"SYSTEMROOT","WINDIR","TEMP","TMP","PATH","COMSPEC","USERPROFILE","LOCALAPPDATA","APPDATA","PATHEXT","HOME","LANG"}}
        proxy=source/"scancore-contained.exe"
        require(proxy.is_file() and not proxy.is_symlink(),"exact staged native proxy")
        expected=os.environ.get("TSUGI_SCANCORE_PROXY_SHA256","")
        require(re.fullmatch(r"[a-f0-9]{64}",expected) and sha(proxy.read_bytes())==expected,"exact native proxy SHA")
        self.log=self.stderr.open("wb")
        self.start=time.monotonic();self.peak=0;self.samples={};self.timings=[]
        phase("proxy-launch")
        self.p=subprocess.Popen([str(proxy),"reading"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=self.log,env=env,cwd=source)
        self.output_dir=source/"worker-evidence"/("contained-data-"+str(self.p.pid))/"output"
        def lines():
            try:
                while True:
                    line=self.p.stdout.readline(2*1024*1024+1)
                    if not line:wire("eof");break
                    if len(line)>2*1024*1024 or not line.endswith(b"\n"):raise RuntimeError("bounded host line")
                    if line.startswith(b"SCANCORE_QA_PORT "):
                        wire("prelude");self.queue.put({"prelude":line.decode("ascii").strip()})
                    else:wire("json");self.queue.put(json.loads(line))
            except Exception:wire("invalid");self.queue.put({"invalid":True})
        threading.Thread(target=lines,daemon=True).start()
        self.owner={"pkg":PKG,"apk":str(self.path),"signer":self.signer}
        try:
            phase("await-prelude")
            try:first=self.queue.get(timeout=20)
            except queue.Empty:rpc("prelude-timeout");raise
            require(isinstance(first,dict) and set(first)=={"prelude"},"exact native port prelude")
            match=re.fullmatch(r"SCANCORE_QA_PORT ([1-9]\d{0,4})",first["prelude"])
            require(match and 1<=int(match[1])<=65535,"exact local authoring port")
            self.base="https://authored.invalid"
            phase("prelude-validated");phase("hello")
            info=self.call("hello",{},owner=False);require(info["version"]=="21" and "1.6" in info["libs"],"host revision")
            phase("hello-validated");phase("load")
            rows=self.call("load",{},owner=True);require(len(rows)==1 and rows[0]["name"]=="Test Source" and rows[0]["lang"]=="en" and rows[0]["baseUrl"]==self.base,"exact extension inventory")
            self.owner["source"]=rows[0]["id"];require(re.fullmatch(r"-?\d{1,20}",self.owner["source"]),"source ID")
            phase("load-validated");self.cold_ms=round((time.monotonic()-self.start)*1000)
        except Exception:
            before=self.p.poll()
            if before is None:rpc("proxy-running-before-kill")
            else:observed_exit(self.source,"proxy-before-kill.txt",before)
            self.p.kill();self.p.wait(timeout=8);observed_exit(self.source,"proxy-exit.txt",self.p.returncode);self.p.stdin.close();self.log.close()
            raise
    def memory(self,label):
        # The Popen handle is the native proxy, not the actual JVM; do not
        # misrepresent it as Java RAM. Native owner can observe JVM separately.
        self.samples[label]=None
    def call(self,method,params,owner=True):
        # Only the fixed methods used by this authored host are observable.
        marker={"hello":"hello","load":"load","search":"search","details":"details","chapters":"chapters","pages":"pages","fetchImage":"fetch-image","shutdown":"shutdown"}.get(method)
        if marker:rpc("enter-"+marker)
        try:
            value=self._call(method,params,owner)
            if marker:rpc("ok-"+marker)
            return value
        except Exception:
            if marker:rpc("refused-"+marker)
            raise
    def _call(self,method,params,owner=True):
        require(self.p.poll() is None,"host stopped")
        start=time.monotonic();self.seq+=1; q={"id":self.seq,"method":method,"params":{**(self.owner if owner else {}),**params}}
        self.p.stdin.write((dump(q)+"\n").encode());self.p.stdin.flush();rpc("sent")
        deadline=time.monotonic()+20; count=0
        while True:
            try:r=self.queue.get(timeout=max(0.001,deadline-time.monotonic()))
            except queue.Empty:rpc("timeout");raise RuntimeError("host timeout")
            if isinstance(r,dict) and set(r)=={"ask","method","params"}:
                rpc("callback");count+=1;require(count<=8 and len(self.callbacks)<32 and r["method"]=="tsugi-native-broker-v1" and type(r["ask"]) is int and r["ask"]==self.next_ask,"callback exact sequence")
                self.next_ask+=1
                p=r["params"];require(set(p)=={"method","url","headers"} and p["method"]=="GET","callback method")
                u=urllib.parse.urlsplit(p["url"]);base=urllib.parse.urlsplit(self.base)
                require(u.scheme==base.scheme and u.netloc==base.netloc and not u.fragment and not u.username and not u.password,"authored exact origin")
                headers=p["headers"]
                expected_headers={"accept":"application/json, image/png","referer":self.base+"/fixture-network","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"}
                if method=="pages":expected_headers["origin"]=self.base
                require(type(headers) is dict and headers==expected_headers,"exact authored source and network headers")
                if method=="search":allowed={"/search"};require(u.query=="q=one","exact search query")
                elif method=="details": allowed={"/series/1"};require(not u.query,"details query")
                elif method=="chapters":allowed={"/series/1/chapters"};require(not u.query,"chapters query")
                elif method=="pages":allowed={"/chapter/2/pages"};require(not u.query and headers.get("origin")==self.base,"exact chapter context")
                elif method=="fetchImage":
                    page=params["page"]; i=page["index"]
                    allowed={"/img/cover.png"} if params.get("cover") else {f"/img/{i}.png"}|({"/page/1"} if i==1 else set())
                    require(not u.query,"image query")
                else:raise RuntimeError("unexpected callback operation")
                path=u.path;require(path in allowed,"exact authored route")
                if path in Fixture.replies:body=dump(Fixture.replies[path]).encode();mime="application/json"
                elif path=="/img/cover.png":body=COVER;mime="image/png"
                else:require(path in [f"/img/{i}.png" for i in range(3)],"image route");body=PNG[int(path[5])];mime="image/png"
                original=sha(body)
                if mime=="image/png":
                    def text_chunk(marker):
                        b=b"tEXt"+marker;return struct.pack(">I",len(marker))+b+struct.pack(">I",zlib.crc32(b)&0xffffffff)
                    require(body[:8]==b"\x89PNG\r\n\x1a\n" and body[12:16]==b"IHDR" and body[8:12]==bytes([0,0,0,13]),"authored PNG structure")
                    body=body[:33]+text_chunk(b"tsugi-network\0proof")+text_chunk(b"tsugi-app\0proof")+body[33:]
                self.callbacks.append({"generation":self.generation,"outerSeq":self.seq,"callbackSeq":r["ask"],"method":method,"path":path,"sourceHeader":True,"networkHeader":True,"chapter":"Chapter 2" if method=="pages" and headers.get("origin")==self.base else None,"terminalSha":sha(body),"originalSha":original})
                reply={"id":0,"method":"answer","params":{"ask":r["ask"],"result":{"status":"200","mime":mime,"bodyHex":body.hex()}}}
                self.p.stdin.write((dump(reply)+"\n").encode());self.p.stdin.flush();rpc("answered");continue
            break
        # Any browser solver or unknown callback fails closed.
        if not (isinstance(r,dict) and set(r)=={"id","result"} and r["id"]==self.seq):
            if isinstance(r,dict) and set(r)=={"invalid"}:rpc("invalid-frame")
            elif isinstance(r,dict) and set(r)=={"id","error"}:
                rpc("error-response")
                if method=="load":record_load_error(self.source,self.p.pid,r,self.seq)
            else:rpc("unexpected-response")
        require(isinstance(r,dict) and set(r)=={"id","result"} and r["id"]==self.seq,"host response refused")
        self.timings.append({"method":method,"elapsedMs":round((time.monotonic()-start)*1000)})
        return r["result"]
    def shutdown(self):
        try:
            if self.p.poll() is None:self.call("shutdown",{},owner=False)
        except Exception:pass
        finally:
            self.p.stdin.close()
            try:self.p.wait(timeout=8)
            except subprocess.TimeoutExpired:self.p.kill();self.p.wait(timeout=8)
            self.log.close()
            observed_exit(self.source,"proxy-exit.txt",self.p.returncode)
        require(self.p.returncode==0,"host did not exit cleanly")
class Adapter:
    def __init__(self,host,base,work):
        self.h=host;self.base=base;self.work=work
        self.scope=identity(PIN,PKG,host.digest,host.signer,host.owner["source"])
        self.series=None;self.chapter=None;self.manifest=None;self.session=None;self.serial=0;self.slot=None;self.progress=None
        self.delivered=set();self.image_digests=[];self.last_open_manifest=None;self.last_title=None
    def catalogue(self):
        result=self.h.call("search",{"query":"one","page":1,"filters":[]})
        require(not result["hasNextPage"] and len(result["items"])==1,"catalogue")
        row=result["items"][0];require(row["url"]=="/series/1" and row["title"]==TITLE and row["cover"]==self.base+"/img/cover.png","authored catalogue row")
        self.series=row;self.last_title={"id":1,"sourceId":self.h.owner["source"],"readerIdentity":identity(self.scope,row["url"]),"title":row["title"],"thumbnailUrl":"/authored/cover","inLibrary":True,"categories":{"nodes":[]},"unreadCount":1}
        self.h.memory("search")
        return self.last_title
    def detail(self):
        if not self.series:self.catalogue()
        d=self.h.call("details",{"url":self.series["url"]});cs=self.h.call("chapters",{"url":self.series["url"]})
        require(d["title"]==TITLE and d["author"]=="Original author" and len(cs)==1,"authored details")
        c=cs[0];require(c["url"]=="/chapter/2" and c["name"]=="Chapter 2" and c["number"]==2,"exact chapter")
        self.chapter=c
        row={"id":11,"name":c["name"],"chapterNumber":c["number"],"readerIdentity":identity(self.scope,self.series["url"],c["url"]),"isRead":bool(self.progress and self.progress[2]),"isBookmarked":False,"lastPageRead":self.progress[1] if self.progress else 0,"pageCount":3,"scanlator":c.get("scanlator")}
        m={**self.last_title,"author":d["author"],"description":d["description"],"genre":d["genres"],"lastReadChapter":row if self.progress else None}
        return {"manga":m,"chapters":[row]}
    def put(self,page,body,index,cover=False):
        self.slot=None
        # The host API requires a filesystem target. Only this generated, fresh
        # parent-owned path is passed; the renderer never supplies it.
        target=self.h.output_dir/(secrets.token_hex(16)+".png")
        require(target.parent.is_dir() and not target.parent.is_symlink(),"exact child output directory")
        require(not target.exists(),"fresh output")
        r=self.h.call("fetchImage",{"page":page,"target":str(target),"cover":cover})
        require(r["contentType"]=="image/png" and target.is_file() and not target.is_symlink() and target.stat().st_size==len(body)==r["size"] and len(body)<65536,"image byte cap")
        require(target.resolve().parent==target.parent.resolve(),"private target")
        # Authenticate the actual opened handle before reading a guest-produced file.
        with target.open("rb") as f:
            info=os.fstat(f.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_size==len(body) and not (getattr(info,"st_file_attributes",0)&0x400),"ordinary exact image handle")
            k=ctypes.WinDLL("kernel32",use_last_error=True)
            fn=k.GetFinalPathNameByHandleW;fn.argtypes=[ctypes.c_void_p,ctypes.c_wchar_p,ctypes.c_ulong,ctypes.c_ulong];fn.restype=ctypes.c_ulong
            name=ctypes.create_unicode_buffer(32768)
            n=fn(msvcrt.get_osfhandle(f.fileno()),name,len(name),0)
            require(0<n<len(name) and name.value.casefold()==("\\\\?\\"+str(target)).casefold(),"exact output handle identity")
            actual=f.read(len(body)+1)
        require(actual==body,"exact original page bytes");target.unlink()
        self.serial+=1;path=f"/__tsugi_read/page/{self.serial}";self.slot=(path,actual)
        if not cover:self.delivered.add(index);self.image_digests.append((index,sha(actual)))
        self.h.memory("image")
        return path
    def action(self,a):
        k=a.get("kind")
        if k in ("library","library-page"):
            require(k=="library" or a.get("offset")==0,"library offset")
            return {"nodes":[self.catalogue()],"totalCount":1}
        if k=="sources" or k=="source-inventory":
            return {"nodes":[{"id":self.h.owner["source"],"name":"SCANCORE authored source","lang":"en","supportsLatest":True}],"totalCount":1,"complete":True}
        if k in ("catalogue","global-catalogue"):
            require(a.get("source")==self.h.owner["source"] and a.get("query") in ("one",None),"source/query")
            return {"mangas":[self.catalogue()],"hasNextPage":False}
        if k in ("manga","cached-manga"):
            require(a.get("id")==1,"series owner");return self.detail()
        if k=="cover":
            require(a.get("id")==1,"series owner")
            if not self.series:self.catalogue()
            return {"path":self.put({"index":0,"url":"","imageUrl":self.series["cover"]},COVER,0,True)}
        if k=="history" or k=="updates":return {"nodes":[],"totalCount":0}
        if k=="chapter":
            require(a.get("id")==11 and self.session is None,"chapter owner")
            if not self.chapter:self.detail()
            pages=self.h.call("pages",{"url":self.chapter["url"],"name":self.chapter["name"]})
            # Preserve the actual full ordered Page descriptor from source, including
            # nonempty chapter-specific URL, and unresolved middle image URL.
            require(len(pages)==3 and all(set(p)=={"index","url","imageUrl"} and p["index"]==i and p["url"]==f"/page/{i}" and p["imageUrl"]==(self.base+f"/img/{i}.png" if i!=1 else "") for i,p in enumerate(pages)),"ordered exact descriptors")
            manifest=identity(self.scope,self.chapter["url"],pages);self.last_open_manifest=manifest
            if self.progress:require(self.progress[0]==manifest,"manifest changed")
            self.manifest=pages; self.session="chapter-"+str(secrets.randbelow(10**18)+1);self.slot=None;self.delivered.clear()
            return {"id":11,"session":self.session,"mangaId":1,"pageCount":3,"lastPageRead":self.progress[1] if self.progress else 0,"isRead":bool(self.progress and self.progress[2])}
        if k=="page":
            require(a.get("chapterId")==11 and self.session is not None and type(a.get("index")) is int and 0<=a["index"]<3,"active chapter and page index")
            i=a["index"];return {"path":self.put(self.manifest[i],PNG[i],i),"index":i}
        if k=="progress":
            i=a.get("index")
            require(a.get("chapterId")==11 and a.get("session")==self.session and self.session is not None and type(i) is int and i in self.delivered and type(a.get("finished")) is bool,"progress owner/observed page")
            require(not a["finished"] or (i==2 and self.delivered=={0,1,2}),"no early finish")
            finish=a["finished"] or bool(self.progress and self.progress[2]);self.progress=(self.last_open_manifest,i,finish)
            record=self.work/"progress.json";tmp=record.with_suffix(".tmp")
            with tmp.open("w") as f:f.write(dump(self.progress));f.flush();os.fsync(f.fileno())
            os.replace(tmp,record)
            return {"chapter":{"id":11,"lastPageRead":i,"isRead":finish}}
        if k=="close-chapter":
            require(a.get("chapterId")==11 and a.get("session")==self.session and self.session is not None,"close owner")
            self.session=None;self.slot=None;self.manifest=None;self.delivered.clear()
            if self.progress:require(tuple(json.loads((self.work/"progress.json").read_text()))==self.progress,"native progress roundtrip")
            return {"closed":True}
        raise RuntimeError("Unhandled fixture action")
    def command(self,a):
        if set(a)=={"image"}:
            require(self.slot is not None and self.slot[0]==a["image"],"expired native slot")
            body=self.slot[1];return {"bytes":list(body),"sha":sha(body),"mime":"image/png"}
        return self.action(a)
def native_receipt(source,pid):
    p=source/"worker-evidence"/("scancore-receipt-"+str(pid)+".json")
    i=p.lstat();require(stat.S_ISREG(i.st_mode) and i.st_nlink==1 and 0<i.st_size<=1024 and not(p.is_symlink() or getattr(i,"st_file_attributes",0)&0x400),"exact ordinary native receipt")
    row=json.loads(p.read_bytes())
    bools={"fixtureOnly","zeroCap","lowNonAdmin","exemptionAbsent","sentinelDenied","sentinelUnchanged","positiveControlBefore","positiveControlAfter","noUnplannedConnection","jobActiveZero"}
    require(set(row)==bools|{"schema","mode","proxyPid","javaPid","outcome"} and row["schema"]==1 and row["mode"]=="reading" and row["proxyPid"]==pid and type(row["javaPid"]) is int and 0<row["javaPid"]!=pid and row["outcome"]=="reading-complete" and all(row[x] is True for x in bools),"exact native reading containment receipt")
    return row
def main():
    require(len(sys.argv)==3 and sys.argv[2]=="testext.jar" and sys.platform=="win32" and os.environ.get("GITHUB_ACTIONS")=="true" and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted","disposable hosted Windows signed authored JAR only")
    require(not ctypes.windll.shell32.IsUserAnAdmin(),"standard authored fixture parent required")
    source=pathlib.Path(sys.argv[1]).resolve();extension=source/"contained-stage"/"fixture"/"testext.jar"
    require(re.fullmatch(r"TSUGI-SCANCORE-QA-[a-f0-9]{32}",source.name) and source.parent==pathlib.Path(source.anchor),"exact disposable owned root")
    global TRACE,RPC,WIRE
    TRACE=PhaseTrace(source,"adapter-phases.txt");RPC=PhaseTrace(source,"adapter-rpc.txt");WIRE=PhaseTrace(source,"adapter-wire.txt");phase("manifest")
    require(sha((source/"contained-manifest.tsv").read_bytes())=="a2768ac6c6e2d2c50acac2b920352716a273981bbff75cb4e660f9b969305f44","exact staged manifest")
    require(sha((source/"contained-stage/runtime-manifest.json").read_bytes())=="5c6eddfbfeea62a72e213947bfd0a19dcb8ba8119d64e03575a5802498f09277","exact source-derived runtime manifest")
    with tempfile.TemporaryDirectory(prefix="scancore-parent-",dir=source/"worker-evidence") as tmp:
        work=pathlib.Path(tmp);h=None
        try:
            h=Host(source,extension,work,None);adapter=Adapter(h,h.base,work)
            phase("ready");print("APP_READY",flush=True)
            while True:
                raw=sys.stdin.buffer.readline(16385)
                if not raw:break
                require(len(raw)<=16384 and raw.endswith(b"\n"),"bridge input cap")
                try:
                    q=json.loads(raw);require(isinstance(q,dict),"bridge object");v=adapter.command(q)
                    print("APP_REPLY "+dump({"ok":True,"value":v}),flush=True)
                except Exception:
                    print("APP_REPLY "+dump({"ok":False,"error":"Authored host adapter request refused"}),flush=True)
            phase("verify");require(h.callbacks and all(c["sourceHeader"] and c["networkHeader"] for c in h.callbacks),"both interceptors")
            require(any(c["path"]=="/page/1" for c in h.callbacks),"actual middle resolver")
            require(any(c["path"]=="/chapter/2/pages" and c["chapter"]=="Chapter 2" for c in h.callbacks),"exact chapter context")
            require(any(c["path"]=="/img/cover.png" for c in h.callbacks),"actual cover")
            for i in range(3):require(any(c["path"]==f"/img/{i}.png" for c in h.callbacks),"actual image callback")
            require(all(c["terminalSha"]!=c["originalSha"] for c in h.callbacks if c["path"].startswith("/img/")),"response transformations")
            require(all(any(idx==i and digest==PSHA[i] for idx,digest in adapter.image_digests) for i in range(3)),"exact three original images")
            require(adapter.session is None,"chapter closed")
            report={"fixtureOnly":True,"installedTsugiWindows":False,"upstream":PIN,"runtimeArchiveSha":"674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f","sourceDerivedManifestSha":"5c6eddfbfeea62a72e213947bfd0a19dcb8ba8119d64e03575a5802498f09277","authoredSourceSha":sha((ROOT/"TestSource.java").read_bytes()),"artifact":"testext.jar","artifactSha":h.digest,"sourceId":h.owner["source"],"coldHostLoadMs":h.cold_ms,"operationTimings":h.timings,"images":adapter.image_digests,"parentAuthoredCallbacks":h.callbacks,"allContentSourceAndNetworkHeader":True,"warmupDisabled":True,"bothResponseTransformsExact":True}
            phase("shutdown");child_pid=h.p.pid;finishing=h;h=None;finishing.shutdown()
            phase("native-receipt");report["nativeContainment"]=native_receipt(source,child_pid)
            report["nativeWorkerExitedCleanly"]=True
            report["directFixtureSocketRequests"]=0
            phase("done");print("APP_DONE "+dump(report),flush=True)
        finally:
            if h is not None:h.shutdown()
if __name__=="__main__":main()

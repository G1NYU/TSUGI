import base64, hashlib, json, os, pathlib, queue, re, secrets, subprocess, sys, tempfile, threading, time, urllib.request, zipfile
ROOT=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-reader-host-lab"; ROOT.mkdir(exist_ok=True)
OUT=pathlib.Path(os.environ["GITHUB_WORKSPACE"])/"host-benchmark-evidence";OUT.mkdir(exist_ok=True)
host=sys.argv[1]
def log(**data): print(json.dumps(data),flush=True); (OUT/(host+".jsonl")).open("a",encoding="utf-8").write(json.dumps(data)+"\n")
def download(url,digest,size,filename):
    dest=ROOT/filename
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI-host-benchmark"}),timeout=120) as a, dest.open("wb") as b:
        h=hashlib.sha256();n=0
        while chunk:=a.read(1024*1024): h.update(chunk);n+=len(chunk);b.write(chunk)
    assert h.hexdigest()==digest and n==size,(url,n,h.hexdigest());log(download=filename,bytes=n,sha256=digest)
    return dest
def extract(src,d):
    d.mkdir(exist_ok=True)
    with zipfile.ZipFile(src) as z:
        for i in z.infolist():
            p=(d/i.filename).resolve()
            assert p.is_relative_to(d.resolve());assert not (i.external_attr>>16)&0o170000==0o120000
        z.extractall(d)
def filehash(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def get_tree(p):return sum(x.stat().st_size for x in p.rglob("*") if x.is_file())
def memory(pid):
    script=f"$p=Get-Process -Id {pid} -ErrorAction Stop; [ordered]@{{pid=$p.Id;workingSetBytes=$p.WorkingSet64;privateBytes=$p.PrivateMemorySize64;cpu=$p.CPU}}|ConvertTo-Json -Compress"
    return json.loads(subprocess.check_output(["powershell","-NoProfile","-NonInteractive","-Command",script],text=True))
def start(args,env,cwd,label):
    err=(OUT/(host+"-"+label+".stderr.txt")).open("w",encoding="utf-8")
    t=time.perf_counter();p=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=err,cwd=cwd,env=env,text=True,encoding="utf-8",bufsize=1)
    q=queue.Queue()
    def read():
        for l in p.stdout:q.put(l.rstrip())
        q.put(None)
    threading.Thread(target=read,daemon=True).start()
    return p,q,t,err
def line(q,deadline):
    s=q.get(timeout=max(0.1,deadline-time.monotonic()));assert s is not None,"child stdout closed";return s
def stop(p,err):
    try:
        p.stdin.close(); p.wait(timeout=10)
    except subprocess.TimeoutExpired:
        p.terminate();p.wait(timeout=10);raise
    finally:err.close()
    assert p.returncode==0,p.returncode
jroot=pathlib.Path(os.environ["TSUGI_BENCH_JRE"]);java=jroot/"bin/java.exe";assert java.is_file()
log(java=str(java),sha256=filehash(java),runtimeBytes=get_tree(jroot),version=subprocess.run([str(java),"-version"],capture_output=True,text=True,check=True).stderr)
# The published TSUGI JRE omitted the standard HttpServer module Mango needs.
modules=sorted({l.split("@",1)[0] for l in subprocess.check_output([str(java),"--list-modules"],text=True).splitlines() if l.strip()})
assert "jdk.httpserver" not in modules
zulu=download("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip","01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e",230212748,"zulu25-exact-jdk.zip")
zd=ROOT/"zulu25-jdk";extract(zulu,zd); match=list(zd.rglob("bin/jlink.exe"));assert len(match)==1,match;jdk=match[0].parent.parent
ver=subprocess.run([str(jdk/"bin/java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "25.0.5.1" in ver and "Zulu25.38+201-CA" in ver,ver
built=ROOT/"comparison-jre"; subprocess.run([str(jdk/"bin/jlink.exe"),"--module-path",str(jdk/"jmods"),"--add-modules",",".join(modules+["jdk.httpserver"]),"--strip-debug","--no-header-files","--no-man-pages","--compress","zip-6","--output",str(built)],check=True)
old=get_tree(jroot);jroot=built;java=jroot/"bin/java.exe";actual={l.split("@",1)[0] for l in subprocess.check_output([str(java),"--list-modules"],text=True).splitlines() if l.strip()}
assert actual==set(modules)|{"jdk.httpserver"},(actual,set(modules))
log(runtimeAdjusted=True,moduleAdded="jdk.httpserver",modules=sorted(actual),runtimeBytes=get_tree(jroot),publishedJavaRuntimeBytes=old,deltaBytes=get_tree(jroot)-old,sha256=filehash(java),version=ver)
if host=="mango":
    archive=download("https://github.com/apixelsnet/mango/releases/download/v1.9.2/mango-1.9.2-windows-x86_64.zip","b2d5680e45754097b45a8d5941570668e5530b725146ae7c5cbd64e006564f5b",145216488,"mango.zip")
    d=ROOT/"mango";extract(archive,d); matches=list(d.rglob("mango-host.jar"));assert len(matches)==1,matches
    lib=matches[0].parent;rt=lib/"runtime.jar";assert rt.is_file()
    classpath=";".join(map(str,[matches[0],rt]))
    log(hostCommit="bf76f3514c1385195b56f04f364afd60b74418f1",hostPackageBytes=get_tree(lib),hostFiles={p.name:{"bytes":p.stat().st_size,"sha256":filehash(p)} for p in lib.iterdir() if p.is_file()})
else:
    lib=pathlib.Path(os.environ["HANTHO_HOST_LIB"]);assert lib.is_dir()
    classpath=str(lib/"*")
    log(hostCommit="5f4da655093bea6a42ac8b057f46749e216a470e",hostPackageBytes=get_tree(lib),hostFiles={p.name:{"bytes":p.stat().st_size,"sha256":filehash(p)} for p in lib.iterdir() if p.is_file()})
# An inert fixture only: one exact fake source, no network external, one synthetic
# title, chapter, page manifest. Java bridge uses host's Source ABI directly.
fixture=ROOT/"fixture";fixture.mkdir()
source=fixture/"Synthetic.java"
source.write_text("""
package tsugi.bench;
import eu.kanade.tachiyomi.source.online.HttpSource;
import eu.kanade.tachiyomi.source.model.*;
import kotlin.coroutines.Continuation;
import java.lang.reflect.*;
import java.util.*;
public final class Synthetic extends HttpSource {
  public long getId(){ return 922337203685477000L; }
  public String getName(){ return "TSUGI Synthetic"; }
  public String getLang(){ return "en"; }
  public boolean getSupportsLatest(){ return true; }
  public String getBaseUrl(){ return System.getenv("TSUGI_BENCH_IMAGE_URL"); }
  public String getMangaUrl(SManga m){ return getBaseUrl()+m.getUrl(); }
  public String getChapterUrl(SChapter c){ return getBaseUrl()+c.getUrl(); }
  public FilterList getFilterList(){try{return (FilterList)make("FilterList");}catch(Exception e){throw new RuntimeException(e);}}
  public Object getPopularManga(int page,Continuation c){try{return make("MangasPage",List.of(manga()),false);}catch(Exception e){throw new RuntimeException(e);}}
  public Object getLatestUpdates(int page,Continuation c){return getPopularManga(page,c);}
  public Object getSearchManga(int page,String query,FilterList filters,Continuation c){return getPopularManga(page,c);}
  public Object getMangaUpdate(SManga m,List chapters,boolean details,boolean getChapters,Continuation c){try{return make("SMangaUpdate",manga(),List.of(chapter()));}catch(Exception e){throw new RuntimeException(e);}}
  public Object getPageList(SChapter c,Continuation cont){try{return List.of(make("Page",0,"/fixture/page",getBaseUrl()+"/synthetic.png",null));}catch(Exception e){throw new RuntimeException(e);}}
  static Object model(String name) throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+name);
    Object companion=c.getField("Companion").get(null);
    return companion.getClass().getMethod("create").invoke(companion);
  }
  static void set(Object o,String n,Class<?> t,Object v)throws Exception{o.getClass().getMethod(n,t).invoke(o,v);}
  static Object manga()throws Exception { Object o=model("SManga");set(o,"setUrl",String.class,"/fixture/title");set(o,"setTitle",String.class,"TSUGI Synthetic Title");set(o,"setDescription",String.class,"Inert benchmark");return o; }
  static Object chapter()throws Exception { Object o=model("SChapter");set(o,"setUrl",String.class,"/fixture/chapter");set(o,"setName",String.class,"Chapter 1");set(o,"setChapter_number",float.class,1f);return o; }
  static Object make(String n,Object... args)throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+n);
    for(Constructor<?> x:c.getConstructors()) if(x.getParameterCount()==args.length)try{return x.newInstance(args);}catch(IllegalArgumentException e){}
    if(n.equals("FilterList"))for(Constructor<?> x:c.getConstructors())if(x.getParameterCount()==1&&x.getParameterTypes()[0].isArray())return x.newInstance(Array.newInstance(x.getParameterTypes()[0].getComponentType(),0));
    if(n.equals("Page")&&args.length==4)return make(n,args[0],args[1],args[2]);
    throw new IllegalStateException("constructor "+n+" argc "+args.length);
  }
}
""",encoding="utf-8")
jar=fixture/"fixture.jar"
try:
    classes=fixture/"classes";classes.mkdir()
    javac=pathlib.Path(os.environ["JAVA_HOME"])/"bin/javac.exe"
    subprocess.run([str(javac),"-cp",classpath,"-d",str(classes),str(source)],check=True)
    with zipfile.ZipFile(jar,"w",zipfile.ZIP_DEFLATED) as z:
        for f in classes.rglob("*.class"):z.write(f,f.relative_to(classes).as_posix())
        z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="tsugi.bench" android:versionCode="16001" android:versionName="1.6.1"><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value=".Synthetic"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
    key=fixture/"test.p12";jdk=pathlib.Path(os.environ["JAVA_HOME"])/"bin"
    subprocess.run([str(jdk/"keytool.exe"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Synthetic Bench","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
    subprocess.run([str(jdk/"jarsigner.exe"),"-keystore",str(key),"-storepass","fixture-only",str(jar),"synthetic"],check=True)
    subprocess.run([str(jdk/"jarsigner.exe"),"-verify",str(jar)],check=True)
    log(fixtureJarBytes=jar.stat().st_size,sha256=filehash(jar),signed=True)
except Exception as e:log(fixtureBuildError=str(e));jar=None

# A local authored pixel, never connect to a real content website.
import http.server
pixel=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXYQAAAAASUVORK5CYII=")
class Pixel(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path!="/synthetic.png":self.send_error(404);return
        self.send_response(200);self.send_header("Content-Type","image/png");self.send_header("Content-Length",str(len(pixel)));self.end_headers();self.wfile.write(pixel)
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),Pixel)
threading.Thread(target=server.serve_forever,daemon=True).start()
for trial in range(1,4):
    data=ROOT/(host+"-data-"+str(trial));data.mkdir()
    env=os.environ.copy();env.update({"MANGO_HOST_DATA":str(data),"MANGO_HOST_TOKEN":secrets.token_hex(32),"MANGO_HOST_PORT":"0","MANGO_HOST_WATCH_STDIN":"1","MANGO_HOST_WEBVIEW":"0","MANGO_HOST_IDLE_SECONDS":"0","HANTHO_HOME":str(data),"TSUGI_BENCH_IMAGE_URL":"http://127.0.0.1:"+str(server.server_port)})
    flags=["-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1","-Djava.awt.headless=true","-Duser.home="+str(data)]
    p,q,t,err=start([str(java),*flags,"-cp",classpath,("mango.host.MainKt" if host=="mango" else "hantho.host.MainKt")],env,data,str(trial))
    seq=0
    def han(op,**kwargs):
        global seq
        seq+=1;p.stdin.write(json.dumps({"id":seq,"op":op,**kwargs})+"\n");p.stdin.flush()
        result=json.loads(line(q,time.monotonic()+30));assert result["id"]==seq and result["ok"],result;return result["result"]
    def mango(method,path,body=None,raw=False):
        req=urllib.request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,headers={"Authorization":"Bearer "+env["MANGO_HOST_TOKEN"],"Content-Type":"application/json"})
        try:
            with urllib.request.urlopen(req,timeout=30) as r: return r.read() if raw else json.load(r)
        except urllib.error.HTTPError as e:raise RuntimeError(f"{method} {path}: HTTP{e.code} {e.read(2000)!r}") from e
    try:
        if host=="mango":
            ready=line(q,time.monotonic()+40);deadline=time.monotonic()+40
            while not ready.startswith("MANGO_HOST_READY port="):ready=line(q,deadline)
            port=int(re.search(r"port=(\d+)",ready).group(1));assert "protocol=7" in ready;base="http://127.0.0.1:"+str(port)
            health=mango("GET","/health");log(trial=trial,phase="health",health=health)
        else:assert han("ping")=="pong"
        readyMs=round((time.perf_counter()-t)*1000,1);log(trial=trial,phase="ready",readyMs=readyMs,**memory(p.pid))
        time.sleep(30);log(trial=trial,phase="idle30",**memory(p.pid))
        if trial==1:
            time.sleep(30);log(trial=trial,phase="idle60",**memory(p.pid))
        if jar is not None:
            try:
                begin=time.perf_counter()
                if host=="mango":
                    install=mango("POST","/extensions/install",{"jar":base64.b64encode(jar.read_bytes()).decode(),"sha256":filehash(jar),"pkg":"tsugi.bench","versionCode":16001});sid=install["sources"][0]["id"]
                    assert str(sid)=="922337203685477000"
                    def call(op,body):return mango("POST",f"/sources/{sid}/{op}",body)
                    popular=call("popular",{"page":1});search=call("search",{"page":1,"query":"synthetic"});m=popular["mangas"][0];assert m["title"]=="TSUGI Synthetic Title" and search["mangas"][0]["title"]==m["title"]
                    update=call("manga",{"manga":m});ch=update["chapters"][0]; assert ch["name"]=="Chapter 1"
                    pages=call("pages",{"chapter":ch});assert len(pages["pages"])==1
                    image=mango("POST",f"/sources/{sid}/image",{"page":pages["pages"][0]},raw=True);assert image==pixel
                else:
                    install=han("load",jar=str(jar));sid=install["sources"][0]["id"];assert str(sid)=="922337203685477000"
                    popular=han("popular",source=sid,page=1);search=han("search",source=sid,query="synthetic",page=1);m=popular["mangas"][0];assert m["title"]=="TSUGI Synthetic Title" and search["mangas"][0]["title"]==m["title"]
                    update=han("manga",source=sid,manga=m);ch=update["chapters"][0];assert ch["name"]=="Chapter 1";pages=han("pages",source=sid,chapter=ch);assert len(pages)==1
                    imagefile=data/"synthetic.png";image=han("image",source=sid,page=pages[0],out=str(imagefile));assert imagefile.read_bytes()==pixel
                log(trial=trial,phase="syntheticCatalogSearchDetailsPageManifestImage",elapsedMs=round((time.perf_counter()-begin)*1000,1),**memory(p.pid))
                time.sleep(30);log(trial=trial,phase="loadedIdle30",**memory(p.pid))
            except Exception as e: log(trial=trial,phase="fixtureFailure",error=str(e)); print((OUT/(host+"-"+str(trial)+".stderr.txt")).read_text(errors="replace")[-4000:],flush=True)
    except Exception as exc:
        log(trial=trial,phase="startupOrMeasurementError",error=str(exc));print((OUT/(host+"-"+str(trial)+".stderr.txt")).read_text(errors="replace")[-6000:],flush=True);raise
    finally:stop(p,err)

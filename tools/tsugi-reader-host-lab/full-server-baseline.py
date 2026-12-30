# Private hosted Windows baseline for exact shipped Suwayomi pinned runtime.
# Original synthetic extension only; no third-party source or content access.
import base64, hashlib, http.server, json, os, pathlib, secrets, socket, subprocess, sys, tempfile, threading, time, urllib.request, zipfile
ROOT=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-full-server-bench"
ROOT.mkdir()
OUT=pathlib.Path(os.environ["GITHUB_WORKSPACE"])/"full-server-bench-evidence"
OUT.mkdir(exist_ok=True)
rt=pathlib.Path(os.environ["TSUGI_BENCH_RUNTIME"])
java=rt/"jre/bin/java.exe";server=rt/"bin/Suwayomi-Server.jar"
assert hashlib.sha256(server.read_bytes()).hexdigest()=="dd05d523cc785b7acf90c9feac0bc84c53d5fb3af5ab2a33653646e2076e5217"
jdk=pathlib.Path(os.environ["JAVA_HOME_21_X64"])/"bin"
launcher=ROOT/"launcher";launcher.mkdir()
subprocess.run([str(jdk/"javac.exe"),"--release","21","-d",str(launcher),"packages/desktop/scripts/read-runtime/TsugiReadLauncher.java"],check=True)
cp=os.pathsep.join(map(str,[launcher,server]))
def log(**data):
    print(json.dumps(data),flush=True)
    with (OUT/"full-server.jsonl").open("a",encoding="utf-8") as f:f.write(json.dumps(data)+"\n")
def memory(pid):
    script=f"$p=Get-Process -Id {pid} -ErrorAction Stop; [ordered]@{{pid=$p.Id;workingSetBytes=$p.WorkingSet64;privateBytes=$p.PrivateMemorySize64;cpu=$p.CPU}}|ConvertTo-Json -Compress"
    return json.loads(subprocess.check_output(["powershell","-NoProfile","-NonInteractive","-Command",script],text=True))
log(runtime="Suwayomi v2.4.2373",javaSha256=hashlib.sha256(java.read_bytes()).hexdigest(),jreBytes=sum(x.stat().st_size for x in (rt/"jre").rglob("*") if x.is_file()),serverBytes=server.stat().st_size,javaVersion=subprocess.run([str(java),"-version"],capture_output=True,text=True,check=True).stderr)
fixture=ROOT/"fixture";fixture.mkdir();source=fixture/"Synthetic.java"
source.write_text("""
package tsugi.bench;
import eu.kanade.tachiyomi.source.Source;
import eu.kanade.tachiyomi.source.SourceFactory;
import java.lang.reflect.*;
import java.util.*;
public final class Synthetic implements SourceFactory {
  public List<Source> createSources() {
    try { Class<?> c=Class.forName("eu.kanade.tachiyomi.source.CatalogueSource");
      return List.of((Source)Proxy.newProxyInstance(c.getClassLoader(),new Class<?>[]{c},(p,m,a)-> {
      String n=m.getName();
      switch(n) {
        case "getId": return 922337203685477000L;
        case "getName": return "TSUGI Synthetic";
        case "getLang": return "en";
        case "getSupportsLatest": return true;
        case "getSupportsRelatedMangas": case "getDisableRelatedMangasBySearch": case "getDisableRelatedMangas": return false;
        case "getFilterList": return make("FilterList");
        case "getPopularManga": case "getLatestUpdates": case "getSearchManga":
        case "fetchPopularManga": case "fetchLatestUpdates": case "fetchSearchManga": return make("MangasPage",List.of(manga()),false);
        case "getMangaUpdate": return make("SMangaUpdate",manga(),List.of(chapter()));
        case "getMangaDetails": return manga();
        case "getChapterList": return List.of(chapter());
        case "getPageList": return List.of(make("Page",0,"/fixture/page","https://example.invalid/synthetic.png",null));
        case "toString": return "TSUGI Synthetic";
        case "hashCode": return System.identityHashCode(p);
        case "equals":return p==a[0];
        default: if(m.isDefault())return InvocationHandler.invokeDefault(p,m,a);throw new UnsupportedOperationException(n);
      }
    })); } catch(Exception e){throw new RuntimeException(e);}
  }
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
try:
    classes=fixture/"classes";classes.mkdir();jar=fixture/"fixture.jar"
    subprocess.run([str(jdk/"javac.exe"),"--release","21","-cp",str(server),"-d",str(classes),str(source)],check=True)
    with zipfile.ZipFile(jar,"w",zipfile.ZIP_DEFLATED) as z:
        for f in classes.rglob("*.class"):z.write(f,f.relative_to(classes).as_posix())
        z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="tsugi.bench" android:versionCode="16001" android:versionName="1.6.1"><uses-feature android:name="tachiyomi.extension"/><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value=".Synthetic"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
    key=fixture/"test.p12"
    subprocess.run([str(jdk/"keytool.exe"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Synthetic Bench","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
    subprocess.run([str(jdk/"jarsigner.exe"),"-keystore",str(key),"-storepass","fixture-only",str(jar),"synthetic"],check=True)
    cert=subprocess.check_output([str(jdk/"keytool.exe"),"-exportcert","-keystore",str(key),"-storepass","fixture-only","-alias","synthetic"])
    signer=hashlib.sha256(cert).hexdigest();jarbytes=jar.read_bytes()
    log(fixtureJarBytes=len(jarbytes),fixtureSha256=hashlib.sha256(jarbytes).hexdigest(),fixtureSourceId="922337203685477000")
except Exception as e:
    jarbytes=None;signer='0'*64
    log(fixtureBuildError=type(e).__name__+': '+str(e)[:200])
def varint(n):
    b=bytearray()
    while n>=128:b.append((n&127)|128);n>>=7
    b.append(n);return bytes(b)
def field(n,b):
    if isinstance(b,str):b=b.encode()
    return varint(n*8+2)+varint(len(b))+b
def num(n,v):return varint(n*8)+varint(v)
def index(root):
    resources=field(1,"https://example.invalid/fixture.apk")+field(2,"https://example.invalid/fixture.png")+field(501,root+"/fixture.jar")
    source=num(1,922337203685477000)+field(2,"TSUGI Synthetic")+field(3,"en")
    extension=field(1,"TSUGI Synthetic")+field(2,"tsugi.bench")+field(3,resources)+field(4,"1.6")+num(5,16001)+field(6,"1.6.1")+num(7,1)+field(8,source)
    return field(1,"TSUGI Synthetic Fixture Store")+field(2,"Fixture")+field(3,signer)+field(4,field(1,"https://example.invalid"))+field(101,field(1,extension))
class FixtureServer(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path=="/index.pb":b=index("http://127.0.0.1:"+str(self.server.server_address[1]));ctype="application/octet-stream"
        elif self.path=="/fixture.jar":b=jarbytes;ctype="application/java-archive"
        else:self.send_error(404);return
        self.send_response(200);self.send_header("Content-Length",str(len(b)));self.send_header("Content-Type",ctype);self.end_headers();self.wfile.write(b)
    def log_message(self,*a):pass
fixture_server=http.server.ThreadingHTTPServer(("127.0.0.1",0),FixtureServer)
threading.Thread(target=fixture_server.serve_forever,daemon=True).start()
index_url=f"http://127.0.0.1:{fixture_server.server_address[1]}/index.pb"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
def query(port,auth,document,variables,field,timeout=10):
    data=json.dumps({"query":document,"variables":variables}).encode()
    req=urllib.request.Request(f"http://127.0.0.1:{port}/api/graphql",data=data,headers={"Authorization":"Basic "+auth,"Content-Type":"application/json"})
    with opener.open(req,timeout=timeout) as response:
        assert response.status==200;body=json.loads(response.read(2*1024*1024+1))
    if body.get("errors"):raise RuntimeError("GraphQL "+field+" returned "+str(len(body["errors"]))+" errors")
    result=body["data"][field];assert result is not None,field
    return result
tuned=["-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1"]
for mode,flags in [("default",[]),("tuned",tuned)]:
    for trial in range(1,4):
        data=ROOT/f"{mode}-{trial}";data.mkdir();temp=data/"runtime-temp";temp.mkdir()
        with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        password=secrets.token_hex(32);auth=base64.b64encode(("tsugi-read:"+password).encode()).decode()
        (data/"server.conf").write_text(f'server.ip = "127.0.0.1"\nserver.port = {port}\nserver.webUIEnabled = false\nserver.initialOpenInBrowserEnabled = false\nserver.systemTrayEnabled = false\nserver.kcefEnabled = false\nserver.authMode = "basic_auth"\nserver.authUsername = "tsugi-read"\nserver.authPassword = "{password}"\nserver.extensionRepos = []\nserver.globalUpdateInterval = 0\n',encoding="utf-8")
        args=[str(java),*flags,f"-Djava.io.tmpdir={temp}",f"-Dsuwayomi.tachidesk.config.server.rootDir={data}","-Dsuwayomi.tachidesk.config.server.ip=127.0.0.1",f"-Dsuwayomi.tachidesk.config.server.port={port}","-Dsuwayomi.tachidesk.config.server.webUIEnabled=false","-Dsuwayomi.tachidesk.config.server.initialOpenInBrowserEnabled=false","-Dsuwayomi.tachidesk.config.server.systemTrayEnabled=false","-Dsuwayomi.tachidesk.config.server.syncYomiEnabled=false",'-Dsuwayomi.tachidesk.config.server.syncYomiHost=""','-Dsuwayomi.tachidesk.config.server.syncYomiApiKey=""',"-Dsuwayomi.tachidesk.config.server.syncInterval=0s","-Dsuwayomi.tachidesk.config.server.kcefEnabled=false","-cp",cp,"TsugiReadLauncher"]
        env=os.environ.copy()
        for name in ("JAVA_TOOL_OPTIONS","JDK_JAVA_OPTIONS","_JAVA_OPTIONS"):env.pop(name,None)
        begin=time.perf_counter()
        # Real pinned JVM, authored disposable config; no personal data.
        p=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,cwd=rt,env=env)
        p.stdin.write(b"\x01");p.stdin.flush()
        try:
            while time.perf_counter()-begin<90:
                assert p.poll() is None,"pinned server exited"
                try:
                    v=query(port,auth,"query { aboutServer { version } }",{},"aboutServer",timeout=1)
                    if v["version"]=="v2.4.2373":break
                except (OSError,ValueError,RuntimeError,KeyError):pass
                time.sleep(.25)
            else:raise RuntimeError("pinned server readiness timeout")
            log(mode=mode,trial=trial,phase="ready",readyMs=round((time.perf_counter()-begin)*1000,1),**memory(p.pid))
            time.sleep(30);log(mode=mode,trial=trial,phase="idle30",**memory(p.pid))
            if trial==1:
                time.sleep(30);log(mode=mode,trial=trial,phase="idle60",**memory(p.pid))
            # Same original synthetic fixture as host pilot. No image fetch
            # or catalogue contact outside the authored in-memory source.
            start=time.perf_counter()
            try:
                if jarbytes is None:raise RuntimeError('Original synthetic fixture build unavailable')
                query(port,auth,'mutation($input:AddExtensionStoreInput!){addExtensionStore(input:$input){extensionStore{indexUrl}}}',{"input":{"indexUrl":index_url}},"addExtensionStore",timeout=30)
                query(port,auth,'mutation($input:FetchExtensionsInput!){fetchExtensions(input:$input){__typename}}',{"input":{}},"fetchExtensions",timeout=30)
                ext=query(port,auth,'mutation($input:UpdateExtensionInput!){updateExtension(input:$input){extension{pkgName isInstalled versionName}}}',{"input":{"id":"tsugi.bench","patch":{"install":True}}},"updateExtension",timeout=30)
                assert ext["extension"]["isInstalled"] is True
                a=query(port,auth,'query { sources(first:100){nodes{id name}} }',{},"sources")
                sid=next(x["id"] for x in a["nodes"] if x["name"]=="TSUGI Synthetic")
                assert str(sid)=="922337203685477000"
                def catalogue(kind,q):return query(port,auth,'mutation($input:FetchSourceMangaInput!){fetchSourceManga(input:$input){hasNextPage mangas{id sourceId url title}}}',{"input":{"source":str(sid),"page":1,"type":kind,"query":q}},"fetchSourceManga")
                popular=catalogue("POPULAR",None);search=catalogue("SEARCH","synthetic")
                assert popular["mangas"][0]["title"]=="TSUGI Synthetic Title" and search["mangas"][0]["title"]=="TSUGI Synthetic Title"
                mid=popular["mangas"][0]["id"]
                update=query(port,auth,'mutation($input:FetchMangaAndChaptersInput!){fetchMangaAndChapters(input:$input){manga{id title} chapters{id name}}}',{"input":{"id":mid,"fetchManga":True,"fetchChapters":True}},"fetchMangaAndChapters")
                ch=update["chapters"][0];assert ch["name"]=="Chapter 1"
                pages=query(port,auth,'mutation($input:FetchChapterPagesInput!){fetchChapterPages(input:$input){pages chapter{id pageCount}}}',{"input":{"chapterId":ch["id"]}},"fetchChapterPages")
                assert len(pages["pages"])==1
                log(mode=mode,trial=trial,phase="synthetic",fixtureOk=True,fixtureMs=round((time.perf_counter()-start)*1000,1),**memory(p.pid))
            except Exception as e:
                log(mode=mode,trial=trial,phase="synthetic",fixtureOk=False,error=type(e).__name__+": "+str(e)[:200],**memory(p.pid))
        finally:
            p.stdin.close()
            try:p.wait(timeout=20)
            except subprocess.TimeoutExpired:p.terminate();p.wait(timeout=10);raise
            assert p.returncode==0,"normal EOF shutdown failed"
            log(mode=mode,trial=trial,phase="closed",exit=p.returncode)
fixture_server.shutdown()

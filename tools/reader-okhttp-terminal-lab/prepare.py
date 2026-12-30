import hashlib,io,os,pathlib,shutil,subprocess,sys,tarfile,urllib.request,zipfile
root=pathlib.Path(sys.argv[1]);root.mkdir()
def fetch(url,size,sha,n):
    dest=root.parent/n;h=hashlib.sha256();count=0
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI private authored ABI lab"}),timeout=120) as a,dest.open("xb") as f:
        while b:=a.read(1024*1024):
            count+=len(b);assert count<=size;h.update(b);f.write(b)
    assert count==size and h.hexdigest()==sha,(n,count,h.hexdigest())
    print(n,count,sha,flush=True);return dest
m=fetch("https://github.com/apixelsnet/mango/releases/download/v1.9.2/mango-1.9.2-linux-x86_64.tar.gz",145182247,"1e9fe4afe854621b77ad22d37b2bae45917f3c5062f17e7d556e10e2d0493e12","mango.tar.gz")
with tarfile.open(m) as z:
    rows=[i for i in z.getmembers() if i.isfile() and pathlib.PurePosixPath(i.name).name=="runtime.jar"]
    assert len(rows)==1 and rows[0].size<150_000_000
    with z.extractfile(rows[0]) as a,(root/"runtime.jar").open("xb") as b:shutil.copyfileobj(a,b)
assert hashlib.file_digest((root/"runtime.jar").open("rb"),"sha256").hexdigest()=="a9cb40d2fea9b380a6c23be3ee5382c5b8079cfc19729d0505d4eeb969360f43"
o=fetch("https://repo.maven.apache.org/maven2/com/squareup/okhttp3/okhttp-jvm/5.5.1/okhttp-jvm-5.5.1.jar",963622,"4039527bd1f2e40b66e20b0e52c689cf56074b938ea02678141495f5160f1047","okhttp.jar")
s=fetch("https://repo.maven.apache.org/maven2/com/squareup/okhttp3/okhttp-jvm/5.5.1/okhttp-jvm-5.5.1-sources.jar",424330,"74c09259e1312b5bec280b62cfc7956927c02e157c89fd56ce3c4c5406f9179b","okhttp-sources.jar")
with zipfile.ZipFile(o) as a,zipfile.ZipFile(root/"runtime.jar") as b:
    for name,digest in {"okhttp3/OkHttpClient.class":"ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999","okhttp3/OkHttpClient$Builder.class":"703750d9ac35775af7f138f2594706def33fec331cd45d9eec3d0fc51960d60b","okhttp3/Interceptor.class":"e249b7aadeaaef48ccf30cb78fba0ab62318b6af981d404cf1f82adff57ac793"}.items():
        assert a.namelist().count(name)==b.namelist().count(name)==1
        data=a.read(name);assert data==b.read(name) and hashlib.sha256(data).hexdigest()==digest
    data=b.read("okhttp3/OkHttpClient.class")
    # Negative classpath contains a changed exact target, never executes if agent refuses.
    changed=root/"negative/okhttp3";changed.mkdir(parents=True)
    (changed/"OkHttpClient.class").write_bytes(data[:-1]+bytes([data[-1]^1]))
with zipfile.ZipFile(s) as z:
    source=z.read("commonJvmAndroid/okhttp3/OkHttpClient.kt")
    for needle in (b"constructor() : this(Builder())",b"fun build(): OkHttpClient = OkHttpClient(this)",b"fun interceptors(): MutableList<Interceptor> = interceptors"):
        assert needle in source
jdk=fetch("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-linux_x64.tar.gz",232049680,"fc7a3d9396b443134666b9cf7cd946b532dc1781f5350c725849ac50d16a7198","zulu-jdk.tar.gz")
with tarfile.open(jdk) as z:
    names={pathlib.PurePosixPath(i.name).parts[0] for i in z.getmembers()}
    assert len(names)==1 and not names.intersection((".","..","/"))
    jd=root.parent/"jdk-unpack";jd.mkdir();z.extractall(jd,filter="data")
    (jd/names.pop()).rename(root.parent/"jdk")
jdk=root.parent/"jdk";classes=root/"classes";classes.mkdir()
subprocess.run([str(jdk/"bin/javac"),"--release","25","-cp",str(root/"runtime.jar"),"-d",str(classes),*sorted(str(x) for x in pathlib.Path(__file__).parent.glob("*.java"))],check=True)
manifest=root.parent/"manifest";manifest.write_text("Premain-Class: lab.TerminalAgent\n\n")
subprocess.run([str(jdk/"bin/jar"),"cfm",str(root/"agent.jar"),str(manifest),"-C",str(classes),"."],check=True)
subprocess.run([str(jdk/"bin/jlink"),"--add-modules","java.base,java.instrument,java.logging,java.naming,java.security.jgss,java.sql,java.xml,jdk.crypto.ec,jdk.unsupported","--output",str(root/"jre")],check=True)
assert (root/"jre/bin/java").is_file()
shutil.rmtree(classes)
print("EXACT_OKHTTP_5_5_1_CLASSES_AND_AUTHORED_AGENT_PREPARED")

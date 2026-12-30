"""Build disposable synthetic-only hybrid lab assets; no production package."""
import hashlib, json, os, pathlib, shutil, subprocess, urllib.request, zipfile
base=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-hybrid-assets-prep";base.mkdir()
asset=base/"read-tools-hybrid-lab";asset.mkdir()
src=pathlib.Path(__file__).parent
def sha(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        while b:=f.read(1024*1024):h.update(b)
    return h.hexdigest()
def download(url,size,digest,name):
    p=base/name
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI synthetic hybrid lab"}),timeout=120) as a,p.open("wb") as b:shutil.copyfileobj(a,b)
    assert p.stat().st_size==size and sha(p)==digest,(p.name,p.stat().st_size,sha(p))
    print("verified",p.name,size,digest,flush=True);return p
def unpack(p,d):
    d.mkdir()
    with zipfile.ZipFile(p) as z:
        for i in z.infolist():
            assert (d/i.filename).resolve().is_relative_to(d.resolve())
            assert ((i.external_attr>>16)&0o170000)!=0o120000
        z.extractall(d)
def exactly_one(xs):
    xs=list(xs);assert len(xs)==1,xs;return xs[0]
zulu=download("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip",230212748,"01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e","zulu25.zip")
zd=base/"jdk";unpack(zulu,zd);jdk=exactly_one(zd.rglob("bin/jlink.exe")).parent.parent
version=subprocess.run([str(jdk/"bin/java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "25.0.5.1" in version and "Zulu25.38+201-CA" in version,version
# Exactly the published TSUGI module set plus Mango's one standard HTTP module.
modules="java.base java.compiler java.datatransfer java.desktop java.instrument java.logging java.management java.management.rmi java.naming java.net.http java.prefs java.rmi java.scripting java.se java.security.jgss java.security.sasl java.sql java.sql.rowset java.transaction.xa java.xml java.xml.crypto jdk.accessibility jdk.attach jdk.crypto.ec jdk.httpserver jdk.internal.jvmstat jdk.jdi jdk.jdwp.agent jdk.management jdk.net jdk.unsupported jdk.unsupported.desktop jdk.zipfs".split()
subprocess.run([str(jdk/"bin/jlink.exe"),"--module-path",str(jdk/"jmods"),"--add-modules",",".join(modules),"--strip-debug","--no-header-files","--no-man-pages","--compress","zip-6","--output",str(asset/"jre")],check=True)
actual={l.split("@",1)[0] for l in subprocess.check_output([str(asset/"jre/bin/java.exe"),"--list-modules"],text=True).splitlines()};assert actual==set(modules),actual
mango=download("https://github.com/apixelsnet/mango/releases/download/v1.9.2/mango-1.9.2-windows-x86_64.zip",145216488,"b2d5680e45754097b45a8d5941570668e5530b725146ae7c5cbd64e006564f5b","mango.zip")
md=base/"mango";unpack(mango,md);host=exactly_one(md.rglob("mango-host.jar")).parent
(asset/"host").mkdir()
hashes={"bcprov.jar":"986b0fb92ec10e0c66b43e036ce0077e6150cfaecd1db9fb92b56672e157afe5","mango-host.jar":"229a89cf4b71b5ff3604c5905fafbebb7be976ad0488cf41798d71395be59103","runtime.jar":"a9cb40d2fea9b380a6c23be3ee5382c5b8079cfc19729d0505d4eeb969360f43"}
assert {p.name for p in host.iterdir() if p.is_file()}==set(hashes)
for name,digest in hashes.items():
    assert sha(host/name)==digest;shutil.copyfile(host/name,asset/"host"/name)
cp=os.pathsep.join(str(asset/"host"/name) for name in hashes)
tools=pathlib.Path(os.environ["JAVA_HOME"])/"bin"
(asset/"gate").mkdir();classes=base/"classes";classes.mkdir()
subprocess.run([str(tools/"javac.exe"),"--release","21","-d",str(asset/"gate"),str(src/"TsugiHybridLabLauncher.java")],check=True)
subprocess.run([str(tools/"javac.exe"),"--release","21","-cp",cp,"-d",str(classes),str(src/"Synthetic.java"),str(src/"SyntheticFactory.java")],check=True)
with zipfile.ZipFile(asset/"fixture.jar","w",zipfile.ZIP_DEFLATED) as z:
    for f in classes.rglob("*.class"):z.write(f,f.relative_to(classes).as_posix())
    z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="tsugi.bench" android:versionCode="16001" android:versionName="1.6.1"><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value=".SyntheticFactory"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
key=base/"fixture-only.p12"
subprocess.run([str(tools/"keytool.exe"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Synthetic Lab","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
subprocess.run([str(tools/"jarsigner.exe"),"-keystore",str(key),"-storepass","fixture-only",str(asset/"fixture.jar"),"synthetic"],check=True)
subprocess.run([str(tools/"jarsigner.exe"),"-verify",str(asset/"fixture.jar")],check=True)
manifest={"revision":"bf76f3514c1385195b56f04f364afd60b74418f1","files":[{"path":p.relative_to(asset).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(asset.rglob("*")) if p.is_file()]}
mf=asset/"manifest.json";mf.write_bytes(json.dumps(manifest,separators=(",",":"),sort_keys=True).encode())
with open(os.environ["GITHUB_ENV"],"a",encoding="utf-8") as f:
    f.write(f"TSUGI_HYBRID_LAB_ASSETS={asset}\nTSUGI_HYBRID_LAB_MANIFEST_SHA256={sha(mf)}\n")
print("manifest",len(manifest["files"]),sha(mf),"asset bytes",sum(x["bytes"] for x in manifest["files"]),flush=True)

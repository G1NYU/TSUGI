"""Prepare pinned JRE and exact authored Java protocol fixture only.
No Mango/Keiyoushi/third-party extension is downloaded or executed."""
import hashlib, json, os, pathlib, shutil, subprocess, urllib.request, zipfile
base=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-containment-java-prep";base.mkdir()
asset=pathlib.Path(__file__).parent/"java-assets";asset.mkdir()
src=pathlib.Path(__file__).parent
def sha(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        while b:=f.read(1024*1024):h.update(b)
    return h.hexdigest()
archive=base/"zulu25.zip"
url="https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip"
with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI inert Windows Java containment lab"}),timeout=120) as a,archive.open("wb") as b:shutil.copyfileobj(a,b)
assert archive.stat().st_size==230212748 and sha(archive)=="01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e"
jdkdir=base/"jdk";jdkdir.mkdir()
with zipfile.ZipFile(archive) as z:
    for i in z.infolist():
        assert (jdkdir/i.filename).resolve().is_relative_to(jdkdir.resolve())
        assert ((i.external_attr>>16)&0o170000)!=0o120000
    z.extractall(jdkdir)
js=list(jdkdir.rglob("bin/jlink.exe"));assert len(js)==1
jdk=js[0].parent.parent
version=subprocess.run([str(jdk/"bin/java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "25.0.5.1" in version and "Zulu25.38+201-CA" in version,version
# Same module set as existing exact experimental hybrid JRE, but no host JAR.
modules="java.base java.compiler java.datatransfer java.desktop java.instrument java.logging java.management java.management.rmi java.naming java.net.http java.prefs java.rmi java.scripting java.se java.security.jgss java.security.sasl java.sql java.sql.rowset java.transaction.xa java.xml java.xml.crypto jdk.accessibility jdk.attach jdk.crypto.ec jdk.httpserver jdk.internal.jvmstat jdk.jdi jdk.jdwp.agent jdk.management jdk.net jdk.unsupported jdk.unsupported.desktop jdk.zipfs".split()
subprocess.run([str(jdk/"bin/jlink.exe"),"--module-path",str(jdk/"jmods"),"--add-modules",",".join(modules),"--strip-debug","--no-header-files","--no-man-pages","--compress","zip-6","--output",str(asset/"jre")],check=True)
actual={l.split("@",1)[0] for l in subprocess.check_output([str(asset/"jre/bin/java.exe"),"--list-modules"],text=True).splitlines()};assert actual==set(modules)
source=src/"TsugiPipeFixture.java"
assert subprocess.check_output(["git","rev-parse","HEAD:tools/reader-containment/TsugiPipeFixture.java"],text=True).strip()=="a30e564d5e2bd25d1deb60e433fb51aaafc40b85"
subprocess.run(["git","diff","--exit-code","--",str(source)],check=True)
classes=asset/"classes";classes.mkdir()
subprocess.run([str(jdk/"bin/javac.exe"),"--release","21","-d",str(classes),str(source)],check=True)
# Static direct PE dependency witness, derived only from the verified JRE.
import re
deps=subprocess.check_output(["dumpbin","/DEPENDENTS",str(asset/"jre/bin/server/jvm.dll")],text=True,errors="replace")
names=sorted(set(x.lower() for x in re.findall(r"^\s+([A-Za-z0-9._-]+\.dll)\s*$",deps,re.M|re.I)))
assert 1<=len(names)<=64 and all(len(n)<=120 and ".." not in n for n in names)
(classes/"jvm-deps.txt").write_text("\n".join(names)+"\n",encoding="ascii")
print("JVM static dependencies:",", ".join(names))
manifest={"fixture_blob":"a30e564d5e2bd25d1deb60e433fb51aaafc40b85","runtime_archive_sha256":sha(archive),"files":[{"path":p.relative_to(asset).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(asset.rglob("*")) if p.is_file()]}
(asset/"manifest.json").write_text(json.dumps(manifest,separators=(",",":")),encoding="utf-8")
print("Prepared exact Zulu JRE and authored class only:",len(manifest["files"]),"files",sum(f["bytes"] for f in manifest["files"]),"bytes")

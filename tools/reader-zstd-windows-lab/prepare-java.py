"""Prepare pinned JRE, authored codec fixture and exact upstream Maven dependency. No publisher extension."""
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
def fetch_exact(url,path,size,digest):
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI private inert Windows zstd lab"}),timeout=120) as a,path.open("xb") as b:
        h=hashlib.sha256();n=0
        while chunk:=a.read(1024*1024):n+=len(chunk);assert n<=size;h.update(chunk);b.write(chunk)
    assert n==size and h.hexdigest()==digest
libs=asset/"libs";libs.mkdir()
zstd=libs/"zstd-kmp-jvm-0.4.0.jar"
fetch_exact("https://repo.maven.apache.org/maven2/com/squareup/zstd/zstd-kmp-jvm/0.4.0/zstd-kmp-jvm-0.4.0.jar",zstd,1445764,"70c169b6fb10c4106cfbdb0ce117838fc4bf29974316860a66185a1392056821")
kotlin=libs/"kotlin-stdlib-2.2.20.jar"
fetch_exact("https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/2.2.20/kotlin-stdlib-2.2.20.jar",kotlin,1761444,"8836ccffd3585fadda9901244b20d42901d2f3cd581058d8434e2ffabcf3a3e7")
native=asset/"native";native.mkdir()
with zipfile.ZipFile(zstd) as z:
    exact={"com/squareup/zstd/Zstd__JvmZstdKt.class":"17878472f9829f89b92c2b07ca47e03e34d071b4fb605dac2605a3c27981d8c6","com/squareup/zstd/Zstd.class":"5841d54bae3252c4f327c0c2f90b13272f803e021f9d9c6cbc8ce824816adde4","com/squareup/zstd/JniZstdKt.class":"aca5e0db5c54ec5d7fe8ad7426bdaf766d5af6ae3de8cd0edc83b6f0a78648fe","jni/amd64/zstd-kmp.dll":"9087601589884feb784c3cb78ba69cbda3c74907b6a6f20aaaf8082e34fa1401"}
    for n,d in exact.items():
        assert z.namelist().count(n)==1
        assert hashlib.sha256(z.read(n)).hexdigest()==d
    data=z.read("jni/amd64/zstd-kmp.dll");assert len(data)==609792
dll=native/"zstd-kmp.dll";dll.write_bytes(data)
# Passive PE import/export inspection only, never load the dependency during packaging.
import re
headers=subprocess.check_output(["dumpbin","/HEADERS",str(dll)],text=True,errors="replace")
assert "8664 machine (x64)" in headers
dependencies=subprocess.check_output(["dumpbin","/DEPENDENTS",str(dll)],text=True,errors="replace")
expected={"kernel32.dll","api-ms-win-crt-heap-l1-1-0.dll","api-ms-win-crt-runtime-l1-1-0.dll","api-ms-win-crt-stdio-l1-1-0.dll","api-ms-win-crt-string-l1-1-0.dll","api-ms-win-crt-private-l1-1-0.dll"}
assert {n.lower() for n in re.findall(r"^\s+([A-Za-z0-9._-]+\.dll)\s*$",dependencies,re.M|re.I)}==expected,dependencies
exports=subprocess.check_output(["dumpbin","/EXPORTS",str(dll)],text=True,errors="replace")
assert len(set(re.findall(r"Java_com_squareup_zstd_[A-Za-z0-9_]+",exports)))==9,exports
print("Windows PE x64, exact system-only dependencies and nine JNI exports")
licenses=asset/"licenses";licenses.mkdir()
shutil.copyfile(src/"ZSTD-APACHE-2.0.txt",licenses/"ZSTD-APACHE-2.0.txt")
fetch_exact("https://raw.githubusercontent.com/facebook/zstd/1dbc2e09084e843f6c0dcc2d0791610015c50979/LICENSE",licenses/"ZSTD-BSD.txt",1549,"7055266497633c9025b777c78eb7235af13922117480ed5c674677adc381c9d8")
sources=[src/"TsugiPipeFixture.java",src/"Zstd__JvmZstdKt.java",src/"TsugiZstdFixture.java"]
assert subprocess.check_output(["git","rev-parse","HEAD:tools/reader-zstd-windows-lab/TsugiPipeFixture.java"],text=True).strip()=="a30e564d5e2bd25d1deb60e433fb51aaafc40b85"
subprocess.run(["git","diff","--exit-code","--",*[str(s) for s in sources]],check=True)
original=subprocess.check_output([str(jdk/"bin/javap.exe"),"-p","-s","-classpath",str(zstd),"com.squareup.zstd.Zstd__JvmZstdKt"],text=True)
assert "final class com.squareup.zstd.Zstd__JvmZstdKt" in original and "public static final void loadNativeLibrary();" in original and "descriptor: ()V" in original
classes=asset/"classes";classes.mkdir()
subprocess.run([str(jdk/"bin/javac.exe"),"--release","21","-cp",str(zstd)+os.pathsep+str(kotlin),"-d",str(classes),*[str(s) for s in sources]],check=True)
assert {f.relative_to(classes).as_posix() for f in classes.rglob("*.class")}=={"TsugiPipeFixture.class","TsugiZstdFixture.class","com/squareup/zstd/Zstd__JvmZstdKt.class"}
manifest={"fixture_blob":"a30e564d5e2bd25d1deb60e433fb51aaafc40b85","runtime_archive_sha256":sha(archive),"codec_library_sha256":sha(dll),"codec_jar_sha256":sha(zstd),"kotlin_jar_sha256":sha(kotlin),"files":[{"path":p.relative_to(asset).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(asset.rglob("*")) if p.is_file()]}
(asset/"manifest.json").write_text(json.dumps(manifest,separators=(",",":")),encoding="utf-8")
print("Prepared exact Zulu JRE, original pinned Maven codec and authored classes:",
len(manifest["files"]),"files",sum(f["bytes"] for f in manifest["files"]),"bytes")

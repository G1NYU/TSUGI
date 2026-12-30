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
archive=base/"temurin21.zip"
url="https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.9%2B10/OpenJDK21U-jdk_x64_windows_hotspot_21.0.9_10.zip"
with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI inert Windows Java containment lab"}),timeout=120) as a,archive.open("wb") as b:shutil.copyfileobj(a,b)
assert archive.stat().st_size==204962060 and sha(archive)=="1c67df516e9795c0b09f5714bfe151da2e3cc988082042f5bbb60d75e4e63fb5"
# Independently verify the official detached signature using the documented exact fingerprint.
signature=base/"temurin21.sig"
with urllib.request.urlopen(url+".sig",timeout=60) as a,signature.open("wb") as b:shutil.copyfileobj(a,b)
assert signature.stat().st_size==310 and sha(signature)=="4479b24583b6a4f40074b565e75d558451f69483df2f8d1b688e7e2f6dbf865f"
key=base/"adoptium-public.asc"
fingerprint="3B04D753C9050D9A5D343F39843C48A565F8F04B"
with urllib.request.urlopen("https://keyserver.ubuntu.com/pks/lookup?op=get&search=0x"+fingerprint,timeout=60) as a,key.open("wb") as b:shutil.copyfileobj(a,b)
gnupg=base/"gnupg";gnupg.mkdir()
gpg=["gpg","--batch","--homedir","gnupg"]
subprocess.run(gpg+["--import",key.name],cwd=base,check=True)
verification=subprocess.run(gpg+["--status-fd","1","--verify",signature.name,archive.name],cwd=base,capture_output=True,text=True,check=True)
assert any(l.startswith("[GNUPG:] VALIDSIG ") and fingerprint in l.split()[2:] for l in verification.stdout.splitlines()),verification.stdout
print("Verified exact signed official Temurin archive SHA-256:",sha(archive))
jdkdir=base/"jdk";jdkdir.mkdir()
with zipfile.ZipFile(archive) as z:
    for i in z.infolist():
        assert (jdkdir/i.filename).resolve().is_relative_to(jdkdir.resolve())
        assert ((i.external_attr>>16)&0o170000)!=0o120000
    z.extractall(jdkdir)
js=list(jdkdir.rglob("bin/jlink.exe"));assert len(js)==1
jdk=js[0].parent.parent
version=subprocess.run([str(jdk/"bin/java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "21.0.9" in version and "Temurin-21.0.9+10" in version,version
assert (jdk/"legal/java.base/LICENSE").is_file()
license_text=(jdk/"legal/java.base/LICENSE").read_text(encoding="utf-8")
assert "gnu general public license" in license_text.lower(),license_text[:256]
print("Official Java base license retained:",sha(jdk/"legal/java.base/LICENSE"),"additional notice present:",(jdk/"legal/java.base/ADDITIONAL_LICENSE_INFO").is_file())
# Same module set as existing exact experimental hybrid JRE, but no host JAR.
modules="java.base java.compiler java.datatransfer java.desktop java.instrument java.logging java.management java.management.rmi java.naming java.net.http java.prefs java.rmi java.scripting java.se java.security.jgss java.security.sasl java.sql java.sql.rowset java.transaction.xa java.xml java.xml.crypto jdk.accessibility jdk.attach jdk.crypto.ec jdk.httpserver jdk.internal.jvmstat jdk.jdi jdk.jdwp.agent jdk.management jdk.net jdk.unsupported jdk.unsupported.desktop jdk.zipfs".split()
subprocess.run([str(jdk/"bin/jlink.exe"),"--module-path",str(jdk/"jmods"),"--add-modules",",".join(modules),"--strip-debug","--no-header-files","--no-man-pages","--compress","2","--output",str(asset/"jre")],check=True)
actual={l.split("@",1)[0] for l in subprocess.check_output([str(asset/"jre/bin/java.exe"),"--list-modules"],text=True).splitlines()};assert actual==set(modules)
source=src/"TsugiPipeFixture.java"
assert subprocess.check_output(["git","rev-parse","HEAD:tools/reader-containment/TsugiPipeFixture.java"],text=True).strip()=="a30e564d5e2bd25d1deb60e433fb51aaafc40b85"
subprocess.run(["git","diff","--exit-code","--",str(source)],check=True)
classes=asset/"classes";classes.mkdir()
subprocess.run([str(jdk/"bin/javac.exe"),"--release","21","-d",str(classes),str(source)],check=True)
manifest={"fixture_blob":"a30e564d5e2bd25d1deb60e433fb51aaafc40b85","runtime_archive_sha256":sha(archive),"files":[{"path":p.relative_to(asset).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(asset.rglob("*")) if p.is_file()]}
(asset/"manifest.json").write_text(json.dumps(manifest,separators=(",",":")),encoding="utf-8")
print("Prepared exact Temurin21 JRE and authored class only:",len(manifest["files"]),"files",sum(f["bytes"] for f in manifest["files"]),"bytes")

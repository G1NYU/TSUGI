#!/usr/bin/env python3
"""Pair the previously approved exact Windows Zulu JRE in disposable runner."""
import hashlib,pathlib,subprocess,sys,urllib.request,zipfile
root=pathlib.Path(sys.argv[1]).resolve();root.mkdir()
zip_path=root/"zulu25.zip"
size=230212748; expected="01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e"
with urllib.request.urlopen(urllib.request.Request("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip",headers={"User-Agent":"TSUGI authored thin runtime Windows proof"}),timeout=120) as a,zip_path.open("wb") as out:
    n=0
    while b:=a.read(1024*1024):n+=len(b);assert n<=size;out.write(b)
assert n==size
with zip_path.open("rb") as f:assert hashlib.file_digest(f,"sha256").hexdigest()==expected
dest=root/"jdk";dest.mkdir()
with zipfile.ZipFile(zip_path) as z:
    for i in z.infolist():
        assert (dest/i.filename).resolve().is_relative_to(dest)
        assert ((i.external_attr>>16)&0o170000)!=0o120000
    z.extractall(dest)
jdk=list(dest.rglob("bin/jlink.exe"));assert len(jdk)==1;jdk=jdk[0].parent.parent
mods="java.base java.compiler java.datatransfer java.desktop java.instrument java.logging java.management java.management.rmi java.naming java.net.http java.prefs java.rmi java.scripting java.se java.security.jgss java.security.sasl java.sql java.sql.rowset java.transaction.xa java.xml java.xml.crypto jdk.accessibility jdk.attach jdk.crypto.ec jdk.internal.jvmstat jdk.jdi jdk.jdwp.agent jdk.management jdk.net jdk.unsupported jdk.unsupported.desktop jdk.zipfs".split()
out=root/"jre"
subprocess.run([str(jdk/"bin/jlink.exe"),"--module-path",str(jdk/"jmods"),"--add-modules",",".join(mods),"--strip-debug","--no-header-files","--no-man-pages","--compress","zip-6","--output",str(out)],check=True)
actual={l.split("@",1)[0] for l in subprocess.check_output([str(out/"bin/java.exe"),"--list-modules"],text=True).splitlines()}
assert actual==set(mods) and "jdk.httpserver" not in actual
print("APPROVED_WINDOWS_JRE_REPRODUCED",len(list(p for p in out.rglob("*") if p.is_file())),flush=True)

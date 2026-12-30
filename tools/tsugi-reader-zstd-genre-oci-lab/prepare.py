import hashlib, io, json, os, pathlib, shutil, subprocess, sys, tarfile, urllib.request, zipfile, xml.etree.ElementTree as ET
root=pathlib.Path(sys.argv[1]); root.mkdir(mode=0o755)
def fetch(url,size,sha,name):
    f=root.parent/name
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI private OCI ABI lab"}),timeout=120) as a, f.open("xb") as b:
        h=hashlib.sha256(); n=0
        while chunk:=a.read(1024*1024):
            n+=len(chunk); assert n<=size; h.update(chunk); b.write(chunk)
    assert n==size and h.hexdigest()==sha,(name,n,h.hexdigest())
    print("verified",name,n,sha,flush=True);return f
mango=fetch("https://github.com/apixelsnet/mango/releases/download/v1.9.2/mango-1.9.2-linux-x86_64.tar.gz",145182247,"1e9fe4afe854621b77ad22d37b2bae45917f3c5062f17e7d556e10e2d0493e12","mango.tar.gz")
host=root/"host";host.mkdir()
hashes={"bcprov.jar":"986b0fb92ec10e0c66b43e036ce0077e6150cfaecd1db9fb92b56672e157afe5","mango-host.jar":"229a89cf4b71b5ff3604c5905fafbebb7be976ad0488cf41798d71395be59103","runtime.jar":"a9cb40d2fea9b380a6c23be3ee5382c5b8079cfc19729d0505d4eeb969360f43"}
with tarfile.open(mango) as z:
    for name,digest in hashes.items():
        rows=[i for i in z.getmembers() if i.isfile() and pathlib.PurePosixPath(i.name).name==name]
        assert len(rows)==1 and rows[0].size<150_000_000
        with z.extractfile(rows[0]) as src,(host/name).open("xb") as out:shutil.copyfileobj(src,out)
        assert hashlib.file_digest((host/name).open("rb"),"sha256").hexdigest()==digest
jre=fetch("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jre25.0.5.1-linux_x64.tar.gz",61180668,"12277af4957cd249dc7aa50017ddde967a826fa48971b2411752fefe48e5ca8b","zulu.tar.gz")
with tarfile.open(jre) as z:
    names={pathlib.PurePosixPath(i.name).parts[0] for i in z.getmembers()}
    assert len(names)==1 and not names.intersection((".","..","/"))
    # Official digest-pinned archive; data filter prevents escape/special files.
    jd=root.parent/"jre-unpack";jd.mkdir();z.extractall(jd,filter="data")
    (jd/names.pop()).rename(root/"jre")
assert (root/"jre/bin/java").is_file()
# Exact upstream dependency, independently byte-match to the bundled runtime before extracting.
maven="https://repo.maven.apache.org/maven2/com/squareup/zstd/zstd-kmp-jvm/0.4.0/zstd-kmp-jvm-0.4.0"
published=fetch(maven+".jar",1445764,"70c169b6fb10c4106cfbdb0ce117838fc4bf29974316860a66185a1392056821","zstd-kmp-jvm.jar")
sources=fetch(maven+"-sources.jar",8208,"53b879bb8abcfc408c4790b5d5a180ee309b7cf3633fd5cb813591c18b8b8c03","zstd-kmp-sources.jar")
native_name="jni/amd64/libzstd-kmp.so"
exact={
    "com/squareup/zstd/Zstd__JvmZstdKt.class":"17878472f9829f89b92c2b07ca47e03e34d071b4fb605dac2605a3c27981d8c6",
    "com/squareup/zstd/Zstd.class":"5841d54bae3252c4f327c0c2f90b13272f803e021f9d9c6cbc8ce824816adde4",
    "com/squareup/zstd/JniZstdKt.class":"aca5e0db5c54ec5d7fe8ad7426bdaf766d5af6ae3de8cd0edc83b6f0a78648fe",
    native_name:"81dcfd240cbb7a6952b69138e8605bea486c73a478d218fb787540742f6b2b7c",
    "jni/amd64/zstd-kmp.dll":"9087601589884feb784c3cb78ba69cbda3c74907b6a6f20aaaf8082e34fa1401",
}
with zipfile.ZipFile(published) as a,zipfile.ZipFile(host/"runtime.jar") as b:
    for name,digest in exact.items():
        assert a.namelist().count(name)==1 and b.namelist().count(name)==1
        data=a.read(name)
        assert data==b.read(name) and hashlib.sha256(data).hexdigest()==digest
    data=b.read(native_name)
    assert len(data)==687320
with zipfile.ZipFile(sources) as z:
    source=z.read("jvmMain/com/squareup/zstd/JvmZstd.kt")
    assert hashlib.sha256(source).hexdigest()=="ae6e0154cf6319bed00a4a9b3e2aa20ccecd8ac8143d10038e975907c9345472"
    assert b"Files.createTempFile" in source and b"System.load(" in source
native=root/"native";native.mkdir()
lib=native/"libzstd-kmp.so";lib.write_bytes(data);lib.chmod(0o444)
header=subprocess.check_output(["readelf","-h",str(lib)],text=True)
dynamic=subprocess.check_output(["readelf","-d",str(lib)],text=True)
sym=subprocess.check_output(["readelf","-Ws",str(lib)],text=True)
import re
assert "ELF64" in header and "Advanced Micro Devices X86-64" in header and "DYN (Shared object file)" in header
assert set(re.findall(r"Shared library: \[([^]]+)\]",dynamic))=={"libpthread.so.0","libc.so.6","libdl.so.2","ld-linux-x86-64.so.2"}
assert "RPATH" not in dynamic and "RUNPATH" not in dynamic
assert len(set(re.findall(r"Java_com_squareup_zstd_[A-Za-z0-9_]+",sym)))==9
print("PINNED_ZSTD_0_4_0_NATIVE_LINKAGE_OK",flush=True)
# Copy the exact BSD license from the vendored zstd source commit and retain Square's Apache2 notice.
bsdl=fetch("https://raw.githubusercontent.com/facebook/zstd/1dbc2e09084e843f6c0dcc2d0791610015c50979/LICENSE",1549,"7055266497633c9025b777c78eb7235af13922117480ed5c674677adc381c9d8","zstd-bsd-license")
licenses=root/"licenses";licenses.mkdir();shutil.copyfile(bsdl,licenses/"ZSTD-BSD.txt")
here=pathlib.Path(__file__).parent
shutil.copyfile(here/"ZSTD-APACHE-2.0.txt",licenses/"ZSTD-APACHE-2.0.txt")
loader=root/"loader";loader.mkdir()
original=subprocess.check_output(["javap","-p","-s","-classpath",str(host/"runtime.jar"),"com.squareup.zstd.Zstd__JvmZstdKt"],text=True)
assert "final class com.squareup.zstd.Zstd__JvmZstdKt" in original and "public static final void loadNativeLibrary();" in original and "descriptor: ()V" in original
subprocess.run(["javac","--release","21","-d",str(loader),str(here/"Zstd__JvmZstdKt.java"),str(here/"TsugiPinnedHostMain.java")],check=True)
expected={"com/squareup/zstd/Zstd__JvmZstdKt.class","TsugiPinnedHostMain.class"}
assert {str(f.relative_to(loader)) for f in loader.rglob("*.class")}==expected
for f in sorted(loader.rglob("*.class")):
    f.chmod(0o444);print("PINNED_LOADER_CLASS",str(f.relative_to(loader)),hashlib.file_digest(f.open("rb"),"sha256").hexdigest())

rows=json.loads(r'''[{"name":"baetoon","pkg":"eu.kanade.tachiyomi.extension.en.baetoon","base":"https://baetoon.com","hosts":["baetoon.com"],"ids":["6907136690809864188"],"version":"1.6.1","code":"106001","size":205914,"digest":"2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.baetoon-v1.6.1.jar","asset":957632456},{"name":"mangadna","pkg":"eu.kanade.tachiyomi.extension.all.mangadna","base":"https://mangadna.com","hosts":["mangadna.com"],"ids":["5181311401760417052","6255493077716027174"],"version":"1.6.4","code":"106004","size":158442,"digest":"3f34f0a96471fbbe757ef8bd6b56195d4f655ed2ebfc655a88f9241743477ffb","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-all.mangadna-v1.6.4.jar","asset":957617095},{"name":"atsumaru","pkg":"eu.kanade.tachiyomi.extension.en.atsumaru","base":"https://atsu.moe","hosts":["atsu.moe"],"ids":["2327480808438768017"],"version":"1.6.32","code":"106032","size":244674,"digest":"5422f2167ee58a3d789aab7c75f63752e2c7b489be6d6b0740d85679e8304248","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.atsumaru-v1.6.32.jar","asset":957632294},{"name":"mangabuddy","pkg":"eu.kanade.tachiyomi.extension.en.mangabuddy","base":"https://mangak.io","hosts":["api.mangak.io"],"ids":["5020395055978987501"],"version":"1.6.47","code":"106047","size":244209,"digest":"aecbcb1798c405ca7f2b3fe684d3ea1c270262c4b686417dd67efe650dcfa547","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangabuddy-v1.6.47.jar","asset":957644456},{"name":"inkora","pkg":"eu.kanade.tachiyomi.extension.en.inkora","base":"https://inkora.spacely.tech","hosts":["api.spacely.tech"],"ids":["3924688286823005722"],"version":"1.6.2","code":"106002","size":193563,"digest":"5971d9145c84a810749cfceaf8a2211a2c02ec4ef27b253fbf25381f0411cdc0","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.inkora-v1.6.2.jar","asset":957640805},{"name":"mangago","pkg":"eu.kanade.tachiyomi.extension.en.mangago","base":"https://www.mangago.me","hosts":["www.mangago.me"],"ids":["2470059397662084186"],"version":"1.6.47","code":"106047","size":181324,"digest":"42934bd00fdce8149adaccf3079ff0093901c025a355dc47ed86adc9343f8db6","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangago-v1.6.47.jar","asset":957647338}]''')
for row in rows:
    sub=root/row["name"];sub.mkdir()
    jar=fetch(row["url"],row["size"],row["digest"],row["name"]+".jar")
    with zipfile.ZipFile(jar) as z:
        names=z.namelist();assert len(names)==len(set(names)) and 20<=len(names)<=2000
        assert sum(i.file_size for i in z.infolist())<16_000_000
        assert not any(n.startswith("com/squareup/zstd/") for n in names)
        row["classes"]=sum(n.endswith(".class") for n in names)
        assert row["classes"]>0
        assert all(not n.startswith("/") and ".." not in pathlib.PurePosixPath(n).parts and not n.lower().endswith((".exe",".dll",".so",".dylib",".dex",".jar")) for n in names)
        manifest=ET.fromstring(z.read("AndroidManifest.xml"))
        a="{http://schemas.android.com/apk/res/android}"
        assert (manifest.attrib["package"],manifest.attrib[a+"versionCode"],manifest.attrib[a+"versionName"])==(row["pkg"],row["code"],row["version"])
        fields={m.attrib[a+"name"]:m.attrib[a+"value"] for m in manifest.findall("./application/meta-data")}
        assert fields["tachiyomi.extension.class"]=="keiyoushi.source.Generated" and fields["tachiyomix.extensionLib"]=="1.6"
        print(row["name"],"authenticated archive inventory",len(names),row["classes"])
    shutil.copyfile(jar,sub/"source.jar")
    cert=sub/"fixture.pem";key=sub/"fixture.key"
    host=row["hosts"][0]
    assert len(row["hosts"])==1
    subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj",f"/CN={host}","-addext",f"subjectAltName=DNS:{host}","-keyout",str(key),"-out",str(cert)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
    key.chmod(0o644)
    subprocess.run(["keytool","-importcert","-noprompt","-alias","local-fixture","-file",str(cert),"-keystore",str(sub/"fixture.p12"),"-storetype","PKCS12","-storepass","fixture-only"],check=True)
    (sub/"fixture.p12").chmod(0o644)
(root/"sources.json").write_text(json.dumps(rows))
here=pathlib.Path(__file__).parent
for filename in ("harness.py","Dockerfile"):shutil.copyfile(here/filename,root/filename)
subprocess.run(["javac","--release","21","-d",str(root),str(here/"VerifyJar.java")],check=True)

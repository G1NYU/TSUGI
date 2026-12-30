import hashlib, io, os, pathlib, shutil, subprocess, sys, tarfile, urllib.request, zipfile, xml.etree.ElementTree as ET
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
jre=fetch("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jre25.0.5.1-linux_x64.tar.gz",61180700,"12277af4957cd249dc7aa50017ddde967a826fa48971b2411752fefe48e5ca8b","zulu.tar.gz")
with tarfile.open(jre) as z:
    names={pathlib.PurePosixPath(i.name).parts[0] for i in z.getmembers()}
    assert len(names)==1 and not names.intersection((".","..","/"))
    # Official digest-pinned archive; data filter prevents escape/special files.
    jd=root.parent/"jre-unpack";jd.mkdir();z.extractall(jd,filter="data")
    (jd/names.pop()).rename(root/"jre")
assert (root/"jre/bin/java").is_file()
jar=fetch("https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-all.komga-v1.6.78.jar",303832,"d5818dc3b545d5758cd520922e70d4a170930951a54370c7babe60293cf70ff8","komga.jar")
with zipfile.ZipFile(jar) as z:
    names=z.namelist();assert len(names)==207 and len(set(names))==207
    assert sum(n.endswith(".class") for n in names)==191
    assert all(not n.startswith("/") and ".." not in pathlib.PurePosixPath(n).parts and not n.lower().endswith((".exe",".dll",".so",".dylib",".dex",".jar")) for n in names)
    manifest=ET.fromstring(z.read("AndroidManifest.xml"))
    a="{http://schemas.android.com/apk/res/android}"
    assert (manifest.attrib["package"],manifest.attrib[a+"versionCode"],manifest.attrib[a+"versionName"])==("eu.kanade.tachiyomi.extension.all.komga","106078","1.6.78")
    values={m.attrib[a+"name"]:m.attrib[a+"value"] for m in manifest.findall("./application/meta-data")}
    assert values["tachiyomi.extension.class"]=="keiyoushi.source.Generated" and values["tachiyomix.extensionLib"]=="1.6" and values["tachiyomix.contentWarning"]=="0"
shutil.copyfile(jar,root/"komga.jar")
here=pathlib.Path(__file__).parent
shutil.copyfile(here/"harness.py",root/"harness.py")
shutil.copyfile(here/"Dockerfile",root/"Dockerfile")
# Compile only the authored verifier; the publisher JAR is never a classpath input.
subprocess.run(["javac","--release","21","-d",str(root),str(here/"VerifyJar.java")],check=True)

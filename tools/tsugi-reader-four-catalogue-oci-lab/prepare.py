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
rows=[["baetoon","baetoon.com","6907136690809864188","1.6.1","106001",143,133,205914,"2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458","19bb42f-0",0],["webnex","webnex.cc","319678837350572744","1.6.15","106015",176,166,224384,"058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2","19bb42f-1",1],["weebcentral","weebcentral.com","2131019126180322627","1.6.30","106030",132,122,180802,"8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb","19bb42f-1",1],["mangarawclub","www.mgeko.cc","734865402529567092","1.6.3","106003",122,112,165995,"3159dccfb0f8d509ec914915145426ee15fe08fdab4b792ad6087043756c891d","9b6656f-0",1]]
(root/"sources.json").write_text(json.dumps(rows))
for name,host,source,version,code,entries,classes,size,digest,tag,warning in rows:
    sub=root/name;sub.mkdir()
    jar=fetch(f"https://github.com/keiyoushi/extensions/releases/download/{tag}/tachiyomi-en.{name}-v{version}.jar",size,digest,name+".jar")
    with zipfile.ZipFile(jar) as z:
        names=z.namelist();assert len(names)==entries and len(set(names))==entries
        assert sum(n.endswith(".class") for n in names)==classes
        assert all(not n.startswith("/") and ".." not in pathlib.PurePosixPath(n).parts and not n.lower().endswith((".exe",".dll",".so",".dylib",".dex",".jar")) for n in names)
        manifest=ET.fromstring(z.read("AndroidManifest.xml"))
        a="{http://schemas.android.com/apk/res/android}"
        assert (manifest.attrib["package"],manifest.attrib[a+"versionCode"],manifest.attrib[a+"versionName"])==(f"eu.kanade.tachiyomi.extension.en.{name}",code,version)
        fields={m.attrib[a+"name"]:m.attrib[a+"value"] for m in manifest.findall("./application/meta-data")}
        assert fields["tachiyomi.extension.class"]=="keiyoushi.source.Generated" and fields["tachiyomix.extensionLib"]=="1.6"
        # Exact byte hash and manifest package/version/class are authenticated now;
        # verify every payload's cryptographic signature inside the sandbox.
    shutil.copyfile(jar,sub/"source.jar")
    cert=sub/"fixture.pem";key=sub/"fixture.key"
    subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj",f"/CN={host}","-addext",f"subjectAltName=DNS:{host}","-keyout",str(key),"-out",str(cert)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
    key.chmod(0o644)
    subprocess.run(["keytool","-importcert","-noprompt","-alias","local-fixture","-file",str(cert),"-keystore",str(sub/"fixture.p12"),"-storetype","PKCS12","-storepass","fixture-only"],check=True)
    (sub/"fixture.p12").chmod(0o644)
here=pathlib.Path(__file__).parent
for filename in ("harness.py","Dockerfile"):shutil.copyfile(here/filename,root/filename)
subprocess.run(["javac","--release","21","-d",str(root),str(here/"VerifyJar.java")],check=True)

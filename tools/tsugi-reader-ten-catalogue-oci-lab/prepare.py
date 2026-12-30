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
rows=json.loads(r'''[{"name":"mangadna","pkg":"eu.kanade.tachiyomi.extension.all.mangadna","base":"https://mangadna.com","hosts":["mangadna.com"],"ids":["5181311401760417052","6255493077716027174"],"version":"1.6.4","code":"106004","size":158442,"digest":"3f34f0a96471fbbe757ef8bd6b56195d4f655ed2ebfc655a88f9241743477ffb","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-all.mangadna-v1.6.4.jar","asset":957617095},{"name":"atsumaru","pkg":"eu.kanade.tachiyomi.extension.en.atsumaru","base":"https://atsu.moe","hosts":["atsu.moe"],"ids":["2327480808438768017"],"version":"1.6.32","code":"106032","size":244674,"digest":"5422f2167ee58a3d789aab7c75f63752e2c7b489be6d6b0740d85679e8304248","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.atsumaru-v1.6.32.jar","asset":957632294},{"name":"flamecomics","pkg":"eu.kanade.tachiyomi.extension.en.flamecomics","base":"https://flamecomics.xyz","hosts":["flamecomics.xyz"],"ids":["8531542650987673943"],"version":"1.6.4","code":"106004","size":192589,"digest":"b08489680af9f3f4ab0d85811474f2f6c42ad9f56ac38dd651fafbf2ac86b469","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.flamecomics-v1.6.4.jar","asset":957636798},{"name":"kuramanga","pkg":"eu.kanade.tachiyomi.extension.en.kuramanga","base":"https://kuramanga.com","hosts":["kuramanga.com"],"ids":["7076475127850729187"],"version":"1.6.5","code":"106005","size":177119,"digest":"80cb88c7e6260df70042d52457c9efa88b0704b839c7a644927f22fc8962ff64","url":"https://github.com/keiyoushi/extensions/releases/download/9b6656f-0/tachiyomi-en.kuramanga-v1.6.5.jar","asset":939777284},{"name":"mangabuddy","pkg":"eu.kanade.tachiyomi.extension.en.mangabuddy","base":"https://mangak.io","hosts":["api.mangak.io"],"ids":["5020395055978987501"],"version":"1.6.47","code":"106047","size":244209,"digest":"aecbcb1798c405ca7f2b3fe684d3ea1c270262c4b686417dd67efe650dcfa547","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangabuddy-v1.6.47.jar","asset":957644456},{"name":"goda","pkg":"eu.kanade.tachiyomi.extension.en.goda","base":"https://manhuascans.org","hosts":["manhuascans.org"],"ids":["4273874799952447458"],"version":"1.6.4","code":"106004","size":135701,"digest":"cbc0ed2807133f240bc2b5428012b2db96208f026352b6601b0dcdb4769b63e5","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.goda-v1.6.4.jar","asset":957637057},{"name":"inkora","pkg":"eu.kanade.tachiyomi.extension.en.inkora","base":"https://inkora.spacely.tech","hosts":["api.spacely.tech"],"ids":["3924688286823005722"],"version":"1.6.2","code":"106002","size":193563,"digest":"5971d9145c84a810749cfceaf8a2211a2c02ec4ef27b253fbf25381f0411cdc0","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.inkora-v1.6.2.jar","asset":957640805},{"name":"mangago","pkg":"eu.kanade.tachiyomi.extension.en.mangago","base":"https://www.mangago.me","hosts":["www.mangago.me"],"ids":["2470059397662084186"],"version":"1.6.47","code":"106047","size":181324,"digest":"42934bd00fdce8149adaccf3079ff0093901c025a355dc47ed86adc9343f8db6","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangago-v1.6.47.jar","asset":957647338},{"name":"mangakakalot","pkg":"eu.kanade.tachiyomi.extension.en.mangakakalot","base":"https://www.mangagoku.com","hosts":["www.mangagoku.com"],"ids":["2528986671771677900"],"version":"1.6.33","code":"106033","size":230501,"digest":"bb98644c37fcfc71d36d63ab1443adc8176ff2e4ae5bb683cd37065906e56bed","url":"https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.mangakakalot-v1.6.33.jar","asset":957647531},{"name":"readcomicsonlinelol","pkg":"eu.kanade.tachiyomi.extension.en.readcomicsonlinelol","base":"https://readcomicsonline.lol","hosts":["readcomicsonline.lol"],"ids":["3920948196044407056"],"version":"1.6.2","code":"106002","size":211590,"digest":"3c1803dbfff026ac7b361adaf31b1964b9e5f7f65274ffb50b33c3414084aed0","url":"https://github.com/keiyoushi/extensions/releases/download/9b6656f-1/tachiyomi-en.readcomicsonlinelol-v1.6.2.jar","asset":939786768}]''')
for row in rows:
    sub=root/row["name"];sub.mkdir()
    jar=fetch(row["url"],row["size"],row["digest"],row["name"]+".jar")
    with zipfile.ZipFile(jar) as z:
        names=z.namelist();assert len(names)==len(set(names)) and 20<=len(names)<=2000
        assert sum(i.file_size for i in z.infolist())<16_000_000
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

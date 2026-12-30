"""Build disposable authored signed JARs. No third-party extensions or network."""
import hashlib, os, pathlib, subprocess, tempfile, zipfile
here=pathlib.Path(__file__).resolve().parent
root=pathlib.Path(tempfile.mkdtemp(prefix="tsugi-registry-fixture-",dir=os.environ["RUNNER_TEMP"])).resolve()
jdk=pathlib.Path(os.environ["JAVA_HOME"]).resolve()/"bin"
def cli(name,*args):
    exe=jdk/(name+(".exe" if os.name=="nt" else ""))
    return subprocess.run([str(exe),*map(str,args)],check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60).stdout
for n in ("primary","wrong"):
    cli("keytool","-genkeypair","-alias","fixture","-keystore",root/(n+".p12"),"-storetype","PKCS12",
        "-storepass","fixture-pass-12","-keypass","fixture-pass-12","-keyalg","RSA","-keysize","2048",
        "-sigalg","SHA256withRSA","-dname","CN=TSUGI Owned Fixture "+n,"-validity","2","-noprompt")
cert=cli("keytool","-exportcert","-alias","fixture","-keystore",root/"primary.p12","-storepass","fixture-pass-12")
(root/"signer.txt").write_text(hashlib.sha256(cert).hexdigest(),encoding="ascii")
verifier=root/"verifier";verifier.mkdir()
cli("javac","--release","21","-d",verifier,here/"VerifyJar.java",here/"VerifyPassiveJar.java")
pkg="eu.kanade.tachiyomi.extension.en.tsugilab"
ids=["-9223372036854775808","9223372036854775807"]
def jar(name,code=106001,package=pkg,source_ids=ids,signer="primary",clazz="fixture.SourceFactory",trap=False):
    build=root/("build-"+name);build.mkdir()
    source=build/"SourceFactory.java"
    values=",".join('"'+x+'"' for x in source_ids)
    initializer="static { if (Boolean.TRUE.booleanValue()) throw new IllegalStateException(\"PASSIVE MUST NOT LOAD\"); } " if trap else ""
    source.write_text("package fixture; public final class SourceFactory { "+initializer+"public static String[] ids() {return new String[]{"+values+"};} }",encoding="ascii")
    cli("javac","--release","21","-d",build,source)
    xml=f'''<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{package}" android:versionCode="{code}" android:versionName="1.6.1"><application><meta-data android:name="tachiyomi.extension.class" android:value="{clazz}"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>'''
    path=root/(name+".jar")
    with zipfile.ZipFile(path,"x",compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("AndroidManifest.xml",xml)
        z.writestr("fixture/SourceFactory.class",(build/"fixture/SourceFactory.class").read_bytes())
        z.writestr("fixture-receipt.txt",name)
    if signer:
        cli("jarsigner","-keystore",root/(signer+".p12"),"-storepass","fixture-pass-12","-keypass","fixture-pass-12",
            "-sigalg","SHA256withRSA","-digestalg","SHA-256",path,"fixture")
    return path
v1=jar("v1")
jar("passive-trap",trap=True)
jar("v2",106002);jar("same-version")
jar("removed-source",106003,source_ids=ids[:1]);jar("other",package=pkg+"other",source_ids=ids[:1])
jar("unsigned",signer=None);jar("wrong-signer",signer="wrong");jar("bad-manifest",106002);jar("bad-class",clazz="fixture.Absent")
with zipfile.ZipFile(v1) as src,zipfile.ZipFile(root/"tampered.jar","x") as dst:
    for info in src.infolist():
        data=src.read(info)
        if info.filename=="fixture-receipt.txt":data+=b"tamper"
        dst.writestr(info,data)
(root/"extra.jar").write_bytes(v1.read_bytes())
with zipfile.ZipFile(root/"extra.jar","a") as z:z.writestr("new-unsigned.txt",b"unsigned")
# Do not leave private signing keys available to the verifier, even in this job.
for n in ("primary","wrong"):(root/(n+".p12")).unlink()
java=jdk/("java.exe" if os.name=="nt" else "java")
with open(os.environ["GITHUB_ENV"],"a",encoding="utf-8") as f:
    f.write(f"TSUGI_REGISTRY_FIXTURE_ROOT={root}\nTSUGI_REGISTRY_JAVA={java}\n")
print("Owned signed JAR fixtures prepared; ephemeral keys removed; no publisher")

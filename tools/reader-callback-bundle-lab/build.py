"""Build the callback-aware variant of the exact accepted authored fixture.
No host/main/extension is executed here; the separate contained native actor gate
must prove the wire exchange. Only signed authored code is replaced.
"""
import hashlib,json,os,pathlib,shutil,subprocess,urllib.request,zipfile
here=pathlib.Path(__file__).parent
asset=here/"java-assets"
manifest=asset/"manifest.json"
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
original_sha="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6"
assert sha(manifest)==original_sha
old=json.loads(manifest.read_bytes())
assert old["revision"]=="bf76f3514c1385195b56f04f364afd60b74418f1" and len(old["files"])==256
runtime=asset/"host/runtime.jar";bcprov=asset/"host/bcprov.jar"
assert sha(runtime)=="409f14edb849a3c89d0cff8d74e9adf6e4f0dfda5172fb9cf35af2035b1d01b8"
assert sha(bcprov)=="986b0fb92ec10e0c66b43e036ce0077e6150cfaecd1db9fb92b56672e157afe5"
with zipfile.ZipFile(runtime) as z:
    for name,digest in {"okhttp3/OkHttpClient.class":"ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999","okhttp3/OkHttpClient$Builder.class":"703750d9ac35775af7f138f2594706def33fec331cd45d9eec3d0fc51960d60b","okhttp3/Interceptor.class":"e249b7aadeaaef48ccf30cb78fba0ab62318b6af981d404cf1f82adff57ac793"}.items():
        assert z.namelist().count(name)==1 and hashlib.sha256(z.read(name)).hexdigest()==digest
base=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-callback-aware-author";base.mkdir()
def download(url,size,digest,name):
    p=base/name;total=0
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"TSUGI authored callback fixture build"}),timeout=120) as a,p.open("xb") as b:
        while chunk:=a.read(1024*1024):total+=len(chunk);assert total<=size;b.write(chunk)
    assert sha(p)==digest,(name,total,sha(p))
    print("verified exact compiler archive",name,total,digest,flush=True)
    return p
def unpack(p,d):
    d.mkdir()
    with zipfile.ZipFile(p) as z:
        for i in z.infolist():
            assert (d/i.filename).resolve().is_relative_to(d.resolve()) and ((i.external_attr>>16)&0o170000)!=0o120000
        z.extractall(d)
def one(paths):
    rows=list(paths);assert len(rows)==1;return rows[0]
jdkzip=download("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip",230212748,"01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e","zulu25.zip")
assert jdkzip.stat().st_size==230212748
jdkdir=base/"jdk";unpack(jdkzip,jdkdir);tools=one(jdkdir.rglob("bin/javac.exe")).parent
version=subprocess.run([str(tools/"java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "25.0.5.1" in version and "Zulu25.38+201-CA" in version
compiler=download("https://github.com/JetBrains/kotlin/releases/download/v2.4.21/kotlin-compiler-2.4.21.zip",150*1024*1024,"7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd","kotlin.zip")
kd=base/"compiler";unpack(compiler,kd);klib=one(kd.rglob("kotlin-compiler.jar")).parent
# Exact reviewed terminal agent/hook/transport, no arbitrary class transform.
agent_classes=base/"agent-classes";agent_classes.mkdir()
agent_src=here/"nested-java"
assert {p.name for p in agent_src.iterdir()}=={"TerminalAgent.java","TerminalHook.java","NestedTransport.java"}
subprocess.run([str(tools/"javac.exe"),"--release","25","-cp",str(runtime),"-d",str(agent_classes),*sorted(str(p) for p in agent_src.glob("*.java"))],check=True)
agent_manifest=base/"agent-manifest";agent_manifest.write_text("Premain-Class: lab.TerminalAgent\n\n",encoding="ascii")
agent=asset/"host/agent.jar";assert not agent.exists()
subprocess.run([str(tools/"jar.exe"),"cfm",str(agent),str(agent_manifest),"-C",str(agent_classes),"."],check=True)
assert 0<agent.stat().st_size<262144
with zipfile.ZipFile(agent) as z:
    classes={n for n in z.namelist() if n.endswith(".class")}
    assert {"lab/TerminalAgent.class","lab/TerminalHook.class","lab/NestedTransport.class"}<=classes
    assert all(n.startswith(("lab/TerminalAgent","lab/TerminalHook","lab/NestedTransport")) for n in classes)
# Exact independently accepted passive class; deliberately separate classpath.
verifier=asset/"host/verifier";verifier.mkdir()
subprocess.run([str(tools/"javac.exe"),"--release","21","-d",str(verifier),str(here/"VerifyPassiveJar.java")],check=True)
assert {p.relative_to(verifier).as_posix() for p in verifier.rglob("*") if p.is_file()}=={"VerifyPassiveJar.class"}
# Recompile only the authored adaptation and fixture. Existing runtime/JRE and
# original upstream licenses are reused byte-for-byte, not restamped.
cp=os.pathsep.join(map(str,[runtime,bcprov,agent]))
host=asset/"host/tsugi-mango-pipe.jar";host.unlink()
subprocess.run([str(tools/"java.exe"),"-cp",str(klib/"*"),"org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-kotlin-home",str(klib.parent),"-no-stdlib","-no-reflect","-cp",cp,"-d",str(host),
    "-jvm-target","21","-nowarn",str(here/"Main.kt"),str(here/"ApplicationRootDir.kt")],check=True)
with zipfile.ZipFile(host) as z:
    assert "mango/host/MainKt.class" in z.namelist() and "xyz/nulldev/ts/config/ApplicationRootDirKt.class" in z.namelist()
classes=base/"fixture-classes";classes.mkdir()
subprocess.run([str(tools/"javac.exe"),"--release","21","-cp",cp,"-d",str(classes),str(here/"Synthetic.java"),str(here/"SyntheticFactory.java")],check=True)
fixture=asset/"fixture.jar";fixture.unlink()
with zipfile.ZipFile(fixture,"x",zipfile.ZIP_DEFLATED) as z:
    for f in sorted(classes.rglob("*.class")):z.write(f,f.relative_to(classes).as_posix())
    z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="eu.kanade.tachiyomi.extension.en.tsugilab" android:versionCode="106001" android:versionName="1.6.1"><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value="tsugi.bench.SyntheticFactory"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
key=base/"fixture-only.p12"
subprocess.run([str(tools/"keytool.exe"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Authored Callback Lab","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
subprocess.run([str(tools/"jarsigner.exe"),"-keystore",str(key),"-storepass","fixture-only","-sigalg","SHA256withRSA","-digestalg","SHA-256",str(fixture),"synthetic"],check=True)
subprocess.run([str(tools/"jarsigner.exe"),"-verify",str(fixture)],check=True)
cert=subprocess.check_output([str(tools/"keytool.exe"),"-exportcert","-alias","synthetic","-keystore",str(key),"-storepass","fixture-only"])
signer_sha=hashlib.sha256(cert).hexdigest()
key.unlink()
assert 0<fixture.stat().st_size<262144
old_rows={r["path"]:r for r in old["files"]}
new_rows=[{"path":p.relative_to(asset).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(asset.rglob("*")) if p.is_file() and p!=manifest]
new={r["path"]:r for r in new_rows}
changed={"host/tsugi-mango-pipe.jar","fixture.jar"}
added={"host/agent.jar","host/verifier/VerifyPassiveJar.class"}
assert set(new)==set(old_rows)|added and len(new)==258
assert {k for k in old_rows if new[k]!=old_rows[k]}==changed
old["files"]=new_rows
manifest.write_bytes(json.dumps(old,separators=(",",":"),sort_keys=True).encode())
receipt={"format":1,"authored_only":True,"network_execution":False,"source":os.environ["GITHUB_SHA"],
    "original_artifact":18251545759,"original_manifest_sha256":original_sha,"manifest_sha256":sha(manifest),
    "immutable_unchanged_files":254,"signer_sha256":signer_sha,"package":"eu.kanade.tachiyomi.extension.en.tsugilab","version_code":106001,
    "entrypoint":"tsugi.bench.SyntheticFactory","source_ids":["-922337203685477000","922337203685477000"],"changed_or_added":[new[k] for k in sorted(changed|added)]}
(here/"CALLBACK-FIXTURE-RECEIPT.json").write_text(json.dumps(receipt,sort_keys=True,indent=2),encoding="utf-8")
print("CALLBACK_AUTHORED_BUNDLE_STATIC_OK",json.dumps(receipt,sort_keys=True),flush=True)

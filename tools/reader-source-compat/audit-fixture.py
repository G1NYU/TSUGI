#!/usr/bin/env python3
"""Authored source-build audit + exact fixture; no real extension/publisher.
Keep thin JARs, original signatures, deterministic order. No arbitrary dedup."""
import collections,hashlib,json,os,pathlib,re,shutil,subprocess,sys,xml.etree.ElementTree as ET,zipfile
project=pathlib.Path(sys.argv[1]).resolve(); data=project/"compat/build/runtime-inventory"
bundle=project/"thin-authored-bundle";bundle.mkdir();(bundle/"host").mkdir();(bundle/"licenses").mkdir()
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
rows=[tuple(line.split("\t")) for line in (data/"artifacts.tsv").read_text().splitlines() if line]
rows=[("project :compat",(data/"compat-jar.txt").read_text().strip())]+rows
priority={"project :compat":0,"project :AndroidCompat":1,"project :AndroidCompat:Config":2,"project :server:server-config":3}
rows.sort(key=lambda r:(priority.get(r[0],4),r[0],r[1]))
paths=[]; entries=[]; classes=collections.defaultdict(list); versions=collections.defaultdict(set); config_resources=[]
for index,(coord,raw) in enumerate(rows):
    path=pathlib.Path(raw)
    need(path.is_file(),"missing resolved artifact")
    if path.suffix==".pom":
        entries.append({"coordinate":coord,"kind":"pom-only","sha256":sha(path),"bytes":path.stat().st_size});continue
    need(path.suffix==".jar",("non-JAR input",coord,path.name))
    need(not coord.startswith("de.femtopedia.dex2jar:"),"DEX converter dependency is forbidden in JAR-only candidate")
    if coord=="org.bouncycastle:bcprov-jdk18on:1.85.2":
        need(sha(path)=="986b0fb92ec10e0c66b43e036ce0077e6150cfaecd1db9fb92b56672e157afe5","signed Bouncy Castle changed")
    if not coord.startswith("project "):
        group,artifact,version=coord.split(":",2);versions[group+":"+artifact].add(version)
    else: group=artifact=version=None
    dest=bundle/"host"/(f"{index:03d}-"+path.name)
    shutil.copyfile(path,dest)
    rel=dest.relative_to(bundle).as_posix()
    paths.append(rel)
    lic=[]
    if group:
        # Gradle cache contains exact resolved POMs by module/version. Missing
        # parent-inherited licenses remain NOASSERTION, not fabricated.
        cache=pathlib.Path(os.environ["GRADLE_USER_HOME"])/"caches/modules-2/files-2.1"/group/artifact/version
        for pom in sorted(cache.rglob("*.pom")):
            try:
                root=ET.parse(pom).getroot()
                for node in root.findall("./{*}licenses/{*}license"):
                    lic.append({"name":node.findtext("{*}name"),"url":node.findtext("{*}url")})
            except ET.ParseError:pass
    else:lic=[{"name":"MPL-2.0 plus Mango Apache-2.0 host source" if coord=="project :compat" else "MPL-2.0"}]
    entries.append({"coordinate":coord,"kind":"jar","path":rel,"bytes":dest.stat().st_size,"sha256":sha(dest),"licenses":lic or [{"name":"NOASSERTION"}]})
    with zipfile.ZipFile(dest) as z:
        for i in z.infolist():
            if i.filename=="server-reference.conf":
                config_resources.append({"coordinate":coord,"sha256":hashlib.sha256(z.read(i)).hexdigest(),"bytes":i.file_size})
            n=re.sub(r"^META-INF/versions/[0-9]+/","",i.filename)
            if n.endswith(".class") and n!="module-info.class":
                classes[n].append({"coordinate":coord,"path":i.filename,"sha256":hashlib.sha256(z.read(i)).hexdigest()})
need(all(len(v)==1 for v in versions.values()),"multiple resolved module versions")
generated=project/"config-resource-generator/build/generated/main/server-reference.conf"
need(generated.is_file() and len(config_resources)==1 and config_resources[0]["coordinate"]=="project :compat" and config_resources[0]["sha256"]==sha(generated),"generated compatibility default missing, duplicated, or changed")
print("EXACT_GENERATED_CONFIG",config_resources,flush=True)

bad=[n for n in classes if re.match(r"^(?:io/javalin/|org/eclipse/jetty/|jakarta/servlet/|org/h2/|org/postgresql/|com/zaxxer/hikari/|suwayomi/tachidesk/(?:MainKt|server/(?:ServerSetupKt|JavalinSetup|settings/generation/|util/(?:WebInterfaceManager|SystemTray))|graphql/(?:server/(?!primitives/)|controller/|queries/|mutations/|subscriptions/)))",n)]
overlaps={n:v for n,v in classes.items() if len({x["coordinate"] for x in v})>1}
# AndroidCompat intentionally provides actual Android implementations in place
# of Android stub class bodies; keep explicit order in this authored prototype.
# Record other duplicate classes as blockers, never silently pick first/last.
def android_override(n,v):
    a={x["coordinate"] for x in v}
    return n.startswith(("android/","androidx/")) and "project :AndroidCompat" in a and len(a)==2 and any(":android-jar:" in x for x in a)
unexpected={n:v for n,v in overlaps.items() if not android_override(n,v)}
witness={"artifactInventory":entries,"generatedConfigResource":config_resources,"forbiddenClasses":bad,"allCrossArtifactDuplicates":overlaps,"unreviewedDuplicates":unexpected,"sourceOnlyBuild":True,"productReady":False,"apkConversionSupported":False,"dynamicDexJarLoading":False}
(project/"dependency-audit.json").write_text(json.dumps(witness,sort_keys=True,indent=2))
print("MINIMAL_THIN_RUNTIME",len(entries),"artifacts",len(classes),"classes",len(overlaps),"cross-artifact duplicates",len(unexpected),"unreviewed, forbidden",len(bad),flush=True)
need(not bad,("forbidden server classes",bad[:20]))
need(not unexpected,("unreviewed cross-artifact duplicates",list(unexpected)[:30]))
# Dependency/verification metadata is newly captured research evidence; no
# publication without reviewing NOASSERTION licenses and duplicate stubs.
for n in ["LICENSE-Mango","NOTICE-Mango","LICENSE-Suwayomi"]:
    shutil.copyfile(project/"authored-fixture"/n,bundle/"licenses"/n)
jdk=pathlib.Path(os.environ["JAVA_HOME"])/"bin"
cp=os.pathsep.join(str(bundle/p) for p in paths)
fixture_classes=project/"fixture-classes";fixture_classes.mkdir()
subprocess.run([str(jdk/"javac"),"--release","21","-cp",cp,"-d",str(fixture_classes),
                str(project/"authored-fixture/Synthetic.java"),str(project/"authored-fixture/SyntheticFactory.java")],check=True)
fixture=bundle/"fixture.jar"
with zipfile.ZipFile(fixture,"w",zipfile.ZIP_DEFLATED) as z:
    for p in sorted(fixture_classes.rglob("*.class")):z.write(p,p.relative_to(fixture_classes).as_posix())
    z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="tsugi.bench" android:versionCode="16001" android:versionName="1.6.1"><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value=".SyntheticFactory"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
key=project/"fixture-only.p12"
subprocess.run([str(jdk/"keytool"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Synthetic Lab","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
subprocess.run([str(jdk/"jarsigner"),"-keystore",str(key),"-storepass","fixture-only",str(fixture),"synthetic"],check=True)
subprocess.run([str(jdk/"jarsigner"),"-verify",str(fixture)],check=True)
manifest={"revision":"bf76f3514c1385195b56f04f364afd60b74418f1","classpath":paths,"files":[{"path":p.relative_to(bundle).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(bundle.rglob("*")) if p.is_file()]}
mf=bundle/"manifest.json";mf.write_bytes(json.dumps(manifest,separators=(",",":"),sort_keys=True).encode())
# Preserve actual previously accepted verifier semantics; adapt only launch
# path/classes + Linux socket ownership check.
verify=(project/"authored-fixture/verify.py").read_text()
verify=verify.replace('assert {p.name for p in (root/"host").glob("*.jar")}=={"runtime.jar","bcprov.jar","tsugi-mango-pipe.jar"}',
    'assert set(m["classpath"])=={p.relative_to(root).as_posix() for p in (root/"host").glob("*.jar")}')
verify=verify.replace('str(root/"jre/bin")','str(pathlib.Path(os.environ["JAVA_HOME"])/"bin")').replace('str(root/"jre/bin/java.exe")','str(pathlib.Path(os.environ["JAVA_HOME"])/"bin/java")')
verify=verify.replace('os.pathsep.join(str(root/"host"/n) for n in ["tsugi-mango-pipe.jar","runtime.jar","bcprov.jar"])','os.pathsep.join(str(root/n) for n in m["classpath"])')
start=verify.index("def assert_no_sockets(p):")
end=verify.index("p=spawn()",start)
verify=verify[:start]+'''def assert_no_sockets(p):
    fds=pathlib.Path("/proc")/str(p.pid)/"fd"
    assert fds.is_dir()
    own=[]
    for f in fds.iterdir():
        try:own.append(str(os.readlink(f)))
        except FileNotFoundError:pass
    assert not any(v.startswith("socket:") for v in own), ("unexpected socket",own)
'''+verify[end:]
v=project/"verify-thin-authored.py";v.write_text(verify)
# This is only the owned synthetic fixture, no real publisher JAR/network.
env={**os.environ,"TSUGI_MANGO_PIPE_BUNDLE":str(bundle),"TSUGI_MANGO_PIPE_MANIFEST_SHA256":sha(mf)}
subprocess.run([sys.executable,str(v)],env=env,check=True)
runs=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-mango-pipe-runs"
need(not list(runs.rglob("*.jar")),"fixture wrote executable JAR under writable data")
for row in manifest["files"]:need(sha(bundle/row["path"])==row["sha256"],"fixture mutated immutable input")
print("JAR_ONLY_NEGATIVE_APK_DYNAMIC_LOAD_AND_NO_WRITABLE_JARS_GREEN",flush=True)
print("MINIMAL_SOURCE_AUTHORED_FIXTURE_GREEN",sha(mf),flush=True)

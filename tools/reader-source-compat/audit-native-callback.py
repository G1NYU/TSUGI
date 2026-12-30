#!/usr/bin/env python3
"""Authored source-build audit + exact fixture; no real extension/publisher.
Keep thin JARs, original signatures, deterministic order. No arbitrary dedup."""
import collections,hashlib,json,os,pathlib,re,shutil,subprocess,sys,xml.etree.ElementTree as ET,zipfile
project=pathlib.Path(sys.argv[1]).resolve(); prior=pathlib.Path(sys.argv[2]).resolve()
data=project/"compat/build/runtime-inventory"
bundle=project/"thin-native-runtime";bundle.mkdir();(bundle/"host").mkdir();(bundle/"licenses").mkdir()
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
# Exact lock files cannot change during Windows replay. Third-party artifact
# bytes must match prior audited artifact; project JARs must reproduce too.
locked=json.loads((prior/"locked-inputs.json").read_bytes())
for row in locked["locks"]:need(sha(project/row["path"])==row["sha256"],"lock changed during replay")
old=json.loads((prior/"dependency-audit.json").read_bytes())
expected={a["coordinate"]:(a["kind"],a["bytes"],a["sha256"]) for a in old["artifactInventory"]}
actual={a["coordinate"]:(a["kind"],a["bytes"],a["sha256"]) for a in entries}
need(len(actual)==len(entries) and len(expected)==len(old["artifactInventory"]),"coordinate ambiguity")

old_manifest=json.loads((prior/"manifest.json").read_bytes())
need(paths==old_manifest["classpath"],"exact prior classpath order")
# Only reviewed host source changed. All dependency/project JARs except :compat must be byte-identical.
need(set(expected)==set(actual),"exact runtime coordinate set")
changed={k for k in expected if expected[k]!=actual[k]}
need(changed=={"project :compat"},"only reviewed owned :compat source changed")
print("CALLBACK_LOCKED_DEPENDENCIES_EXACT",len(actual)-1,"unchanged; compat",actual["project :compat"],flush=True)
agent=pathlib.Path(sys.argv[3]).resolve()
receipt=json.loads((agent/"agent-verifier-receipt.json").read_bytes())
need(sha(agent/"agent.jar")==receipt["agentSha256"] and sha(agent/"verifier/VerifyPassiveJar.class")==receipt["verifierSha256"],"exact reviewed built terminal+passive class receipt")
need(sha(project/"callback-agent/agent.jar")==receipt["agentSha256"],"same compile-only agent")
shutil.copyfile(agent/"agent.jar",bundle/"host/agent.jar")
(bundle/"host/verifier").mkdir();shutil.copyfile(agent/"verifier/VerifyPassiveJar.class",bundle/"host/verifier/VerifyPassiveJar.class")
paths.append("host/agent.jar")
need(sha(generated)==sha(prior/"server-reference.conf"),"exact generated configuration mismatch")

# No runtime discovery: generate a compile-time path array from exact previous
# accepted Linux classpath list, now matched against strict replay bytes.
header=project/"thin_classpath.hpp"
for name in paths:need(bool(re.fullmatch(r"host/[A-Za-z0-9._+-]+\.jar",name)),"unsafe compiled classpath name")
need(0<len(paths)<=128,"compiled classpath count")
header.write_text("#pragma once\ninline constexpr const wchar_t* THIN_AUTHORED_CLASSPATH[] = {\n"+"".join('  L"'+name+'",\n' for name in paths)+"};\n",encoding="ascii",newline="\n")
# Machine-readable dependency provenance and actual archive license texts;
# unknown license declarations stay explicit, not guessed. Research only.
licenses_dir=bundle/"licenses/dependencies";licenses_dir.mkdir()
notices=[];total=0
for i,a in enumerate(entries):
    if a["kind"]!="jar":continue
    with zipfile.ZipFile(bundle/a["path"]) as z:
        j=0
        for info in z.infolist():
            if info.is_dir():continue
            base=info.filename.rsplit("/",1)[-1]
            if not re.match(r"(?i)^(?:LICENSE|LICENCE|NOTICE|COPYING|THIRD[-_ ]?PARTY)(?:[._ -].*)?$",base):continue
            if info.file_size>256*1024:continue
            raw=z.read(info)
            if b"\x00" in raw:continue
            total+=len(raw);need(total<=16*1024*1024,"dependency notices bound")
            safe=re.sub(r"[^A-Za-z0-9._-]","_",base)[:80]
            name=f"{i:03d}-{j:02d}-{safe}";j+=1
            path=licenses_dir/name;path.write_bytes(raw)
            notices.append({"coordinate":a["coordinate"],"sourceEntry":info.filename,"path":path.relative_to(bundle).as_posix(),"sha256":sha(path)})
bom={"bomFormat":"CycloneDX","specVersion":"1.6","version":1,"components":[]}
for a in entries:
    if a["kind"]!="jar":continue
    coord=a["coordinate"]; parts=coord.split(":")
    comp={"type":"library","name":parts[1] if len(parts)==3 else coord,"version":parts[2] if len(parts)==3 else "787a51b5af56231e61ab87ddb1e61fa705f6465f","hashes":[{"alg":"SHA-256","content":a["sha256"]}],"licenses":[{"license":{"name":l.get("name") or "NOASSERTION",**({"url":l["url"]} if l.get("url") else {})}} for l in a.get("licenses",[{"name":"NOASSERTION"}])]}
    if len(parts)==3:comp["group"]=parts[0];comp["purl"]="pkg:maven/"+parts[0]+"/"+parts[1]+"@"+parts[2]
    bom["components"].append(comp)
bom["components"].append({"type":"library","name":"TSUGI terminal callback agent","version":os.environ["GITHUB_SHA"],"hashes":[{"alg":"SHA-256","content":sha(bundle/"host/agent.jar")}],"licenses":[{"license":{"name":"See TSUGI repository LICENSE"}}]})
bom["components"].append({"type":"library","name":"TSUGI passive JAR verifier","version":os.environ["GITHUB_SHA"],"hashes":[{"alg":"SHA-256","content":sha(bundle/"host/verifier/VerifyPassiveJar.class")}],"licenses":[{"license":{"name":"See TSUGI repository LICENSE"}}]})
bom["components"].append({"type":"framework","name":"Azul Zulu OpenJDK runtime","version":"25.0.5.1","hashes":[{"alg":"SHA-256","content":"01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e"}],"licenses":[{"license":{"name":"GPL-2.0 with Classpath Exception; see JRE legal"}}]})
(bundle/"licenses/sbom.json").write_text(json.dumps(bom,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
(bundle/"licenses/dependency-notices.json").write_text(json.dumps(notices,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
print("EXACT_LOCKED_ARTIFACT_REPLAY",len(entries),"notices",len(notices),"license NOASSERTION",sum(any(l.get("name")=="NOASSERTION" for l in a.get("licenses",[])) for a in entries),flush=True)
shutil.copyfile(pathlib.Path(os.environ["GITHUB_WORKSPACE"])/"LICENSE",bundle/"licenses/LICENSE-TSUGI")
for n in ["LICENSE-Mango","NOTICE-Mango","LICENSE-Suwayomi"]:
    shutil.copyfile(project/"authored-fixture"/n,bundle/"licenses"/n)
jdk=pathlib.Path(os.environ["JAVA_HOME"])/"bin"
cp=os.pathsep.join(str(bundle/p) for p in paths)
fixture_classes=project/"fixture-classes";fixture_classes.mkdir()
subprocess.run([str(jdk/"javac"),"--release","21","-cp",cp,"-d",str(fixture_classes),
                str(project/"authored-fixture/Synthetic.java"),str(project/"authored-fixture/SyntheticFactory.java")],check=True)
fixture=project/"authored-fixture.jar"
with zipfile.ZipFile(fixture,"w",zipfile.ZIP_DEFLATED) as z:
    for p in sorted(fixture_classes.rglob("*.class")):z.write(p,p.relative_to(fixture_classes).as_posix())
    z.writestr("AndroidManifest.xml",'<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="eu.kanade.tachiyomi.extension.en.tsugilab" android:versionCode="106001" android:versionName="1.6.1"><application android:label="Tachiyomi: TSUGI Synthetic"><meta-data android:name="tachiyomi.extension.class" android:value="tsugi.bench.SyntheticFactory"/><meta-data android:name="tachiyomix.extensionLib" android:value="1.6"/></application></manifest>')
key=project/"fixture-only.p12"
subprocess.run([str(jdk/"keytool"),"-genkeypair","-noprompt","-alias","synthetic","-storetype","PKCS12","-keystore",str(key),"-storepass","fixture-only","-keypass","fixture-only","-dname","CN=TSUGI Synthetic Lab","-keyalg","RSA","-keysize","2048","-validity","1"],check=True)
subprocess.run([str(jdk/"jarsigner"),"-keystore",str(key),"-storepass","fixture-only",str(fixture),"synthetic"],check=True)
subprocess.run([str(jdk/"jarsigner"),"-verify",str(fixture)],check=True)
cert=subprocess.check_output([str(jdk/"keytool"),"-exportcert","-alias","synthetic","-keystore",str(key),"-storepass","fixture-only"])
signer_sha=hashlib.sha256(cert).hexdigest()
key.unlink()
manifest={"revision":"bf76f3514c1385195b56f04f364afd60b74418f1","classpath":paths,"launch":{"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"},"provenance":{"sourceCommit":os.environ["GITHUB_SHA"],"linuxWitnessSha256":"09cb90c75b737543642cde50b6069d9d4c3505cb4587bcd2a0ce9040c97cc1d3","linuxManifestSha256":"086e71742602f24aa42e2dd504eb37753dbed034697a393030f214eec62351e2","windowsJreZipSha256":"01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e","classpathHeaderSha256":sha(header),"lockedInputReceiptSha256":sha(prior/"locked-inputs.json")},"files":[{"path":p.relative_to(bundle).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(bundle.rglob("*")) if p.is_file()]}
mf=bundle/"manifest.json";mf.write_bytes(json.dumps(manifest,separators=(",",":"),sort_keys=True).encode())
# Source is separately signed and never enters public runtime manifest or classpath.
transfer=project/"windows-transfer";transfer.mkdir()
shutil.copytree(bundle,transfer/"thin-native-runtime")
shutil.copyfile(fixture,transfer/"authored-fixture.jar")
receipt={"format":1,"authoredOnly":True,"networkExecution":False,"source":os.environ["GITHUB_SHA"],"runtimeManifestSha256":sha(mf),"fixtureSha256":sha(fixture),"fixtureBytes":fixture.stat().st_size,"signerSha256":signer_sha,"package":"eu.kanade.tachiyomi.extension.en.tsugilab","versionCode":106001,"versionName":"1.6.1","entrypoint":"tsugi.bench.SyntheticFactory","sourceIds":["-922337203685477000","922337203685477000"]}
(transfer/"authored-fixture-receipt.json").write_text(json.dumps(receipt,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
for q in [header,project/"dependency-audit.json",project/"source-inventory.json",prior/"locked-inputs.json",project/"callback-overlay-receipt.json",agent/"agent-verifier-receipt.json"]:shutil.copyfile(q,transfer/q.name)
need(not any("fixture" in p["path"] for p in manifest["files"]),"no source fixture in native runtime")
print("CALLBACK_SOURCE_OWNED_THIN_STATIC",len(paths),sha(mf),receipt,flush=True)

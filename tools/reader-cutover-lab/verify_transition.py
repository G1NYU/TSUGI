"""Reader-layout transition lab, never a distributable product package.

The old public 1.1.11 package parser sees its required nonempty legacy filenames.
Only the inert new stubs are present there; no old setup logic or server payload.
Future engine-aware admission must independently bind manifest and stub bytes.
This prototype is fixture-only: no real app executable, no publisher execution.
"""
import argparse, hashlib, json, pathlib, re, shutil, struct, subprocess, zipfile
BASE=pathlib.Path(__file__).parent
LEGACY={"current/read-launcher/fetch-read-tools.ps1","current/read-launcher/TsugiReadLauncher.class"}
ENGINE="mango-native-v2-thin-transition"
POLICY="current/reader-policies/"
RUNTIME_PIN="fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345"
POLICY_PIN="d84d7b46b124093917af21b061c67185eeaf4cd54dd6df94f2541cca1c7e1056"
BUNDLE="current/reader-mango/"
FIXTURE_COMMIT="a"*40
def digest_file(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def digest_bytes(b):return hashlib.sha256(b).hexdigest()
def require(ok,what):
    if not ok:raise ValueError(what)
def safe_path(v):
    require(v and len(v)<=240 and "\\" not in v and re.fullmatch(r"[a-zA-Z0-9._+/-]+",v),"unsafe entry")
    require(all(x not in ("",".","..") and not x.endswith(".") and not re.fullmatch(r"(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?",x) for x in v.split("/")),"unsafe path component")
def filemap(z):
    seen={}
    for i in z.infolist():
        require(not i.is_dir(),"fixture expects ordinary files only")
        safe_path(i.filename)
        require(i.filename.casefold() not in seen,"case alias")
        seen[i.filename.casefold()]=i
    return {i.filename:i for i in seen.values()}
def read_hash(z,i):
    with z.open(i) as f:return hashlib.file_digest(f,"sha256").hexdigest()
def new_layout(z,stem,allow_fixture=False):
    files=filemap(z);info=json.loads(z.read("BUILD-INFO.json"))
    require(info.get("package_format")==1,"old package format unchanged")
    engine=info.get("reader_engine")
    require(not any(k.casefold().startswith("current/read-tools/") or k.casefold().endswith("/suwayomi-server.jar") for k in files),"retired runtime present")
    if engine is None:
        require(not any(k.startswith((BUNDLE,POLICY)) for k in files),"undeclared new engine or policy")
        require(LEGACY<=files.keys(),"legacy launcher absent")
        return "legacy"
    require(engine==ENGINE and info.get("reader_engine_schema")==1,"unknown reader-engine schema")
    require(allow_fixture and info.get("reader_transition_fixture_only") is True,"test-only package never public admission")
    require({k for k in files if k.startswith("current/read-launcher/")}==LEGACY,"unexpected legacy setup assets")
    for p in LEGACY:
        require(z.read(p)==(stem/pathlib.PurePosixPath(p).name).read_bytes(),"not exact inert compatibility stub")
    manifest_path=BUNDLE+"manifest.json"
    manifest_bytes=z.read(manifest_path);manifest=json.loads(manifest_bytes)
    require(digest_bytes(manifest_bytes)==info.get("reader_manifest_sha256")==RUNTIME_PIN,"reader manifest identity")
    actual={p for p in files if p.startswith(BUNDLE)}
    expected={manifest_path}|{BUNDLE+f["path"] for f in manifest["files"]}
    require(actual==expected and len(expected)==len(manifest["files"])+1,"unexpected reader payload")
    for row in manifest["files"]:
        path=BUNDLE+row["path"];i=files[path]
        require(i.file_size==row["bytes"] and read_hash(z,i)==row["sha256"],"exact reader file digest")
    require(len(manifest["classpath"])==80 and len(set(manifest["classpath"]))==80 and manifest["provenance"]["sourceCommit"]=="ad08f42d0d565124f0895217c0539350be352b0a","exact thin classpath provenance")
    require({p[len(BUNDLE):] for p in actual if p.endswith(".jar") and not p.startswith(BUNDLE+"jre/")}==set(manifest["classpath"]),"publisher/source JAR never in runtime")
    require(BUNDLE+"host/runtime.jar" not in actual and BUNDLE+"fixture.jar" not in actual and not any(k.startswith(("current/reader-redo/","current/reader-redo-source/")) for k in files),"retired runtime or Redo/source payload present")
    require(manifest["launch"]=={"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"} and BUNDLE+"host/verifier/VerifyPassiveJar.class" in actual,"exact native launch")
    catalog=z.read(POLICY+"catalog.json")
    require(digest_bytes(catalog)==info.get("reader_policy_sha256")==POLICY_PIN,"exact separate policy catalog pin")
    expected_policy={POLICY+"catalog.json"}
    for e in json.loads(catalog)["entries"]:
        h=e["manifest_sha256"];path=e["manifest_path"]
        require(path=="manifests/"+h+".json" and digest_bytes(z.read(POLICY+path))==h,"exact content-addressed policy")
        expected_policy.add(POLICY+path)
    require(expected_policy=={k for k in files if k.startswith(POLICY)},"no extra policy/source payload")
    return "transition-fixture"
def inspect_jars(bundle):
    # Same exact source-owned audit forbidden gate, not broad class-name
    # matching: pure GraphQL config DTOs required for source ABI are allowed.
    bad=[];seen={};duplicates=[]
    pattern=r"^(?:io/javalin/|org/eclipse/jetty/|jakarta/servlet/|org/h2/|org/postgresql/|com/zaxxer/hikari/|suwayomi/tachidesk/(?:MainKt|server/(?:ServerSetupKt|JavalinSetup|settings/generation/|util/(?:WebInterfaceManager|SystemTray))|graphql/(?:server/(?!primitives/)|controller/|queries/|mutations/|subscriptions/)))"
    manifest=json.loads((bundle/"manifest.json").read_bytes())
    for name in manifest["classpath"]:
        with zipfile.ZipFile(bundle/name) as z:
            for n in z.namelist():
                n=re.sub(r"^META-INF/versions/[0-9]+/","",n)
                if n.endswith(".class") and n!="module-info.class":
                    if re.match(pattern,n):bad.append((name,n))
                    if n in seen and seen[n]!=name:duplicates.append((seen[n],name,n))
                    seen[n]=name
    require(len(seen)>=39591 and not bad and not duplicates,"thin source class closure")
    print("NO_FULL_SERVER_OR_DUPLICATED_CLASSES",len(seen),"classes",flush=True)
    return True
def constants(source,name):
    x=re.search(r"const "+name+r":.*?=\s*&\[(.*?)\];",source,re.S)
    require(x is not None,"exact old validator constants")
    return re.findall(r'"([^"]+)"',x.group(1))
def pe():
    b=bytearray(100);b[:2]=b"MZ";struct.pack_into("<I",b,60,64);b[64:68]=b"PE\0\0"
    struct.pack_into("<H",b,68,0x8664);struct.pack_into("<H",b,84,2);struct.pack_into("<H",b,88,0x20b)
    return bytes(b)
def package(out,bundle,stub,policy,old_source,variant):
    required=constants(old_source,"REQUIRED")+constants(old_source,"DESIGN")+constants(old_source,"NATIVE_FONTS")
    pe_names=constants(old_source,"PE_FILES");font=constants(old_source,"FONTS")
    required+=[f"current/web/static/font/{font[i]}.0123456789.{font[i+1]}" for i in range(0,len(font),2)]
    info={"repository":"G1NYU/TSUGI","commit":FIXTURE_COMMIT,"run_id":"123","run_attempt":"1",
        "ref":"refs/heads/research/tsugi-1.1.12-test","releaseVersion":"1.1.12","package_format":1,
        "architecture":"windows-x64","launcher_protocol":1,"edition":"kai","distribution":"tsugi",
        "reader_transition_fixture_only":True}
    if variant!="legacy":info.update(reader_engine=ENGINE,reader_engine_schema=1,reader_manifest_sha256=digest_file(bundle/"manifest.json"),reader_policy_sha256=digest_file(policy/"catalog.json"))
    with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_STORED) as z:
        for name in required:
            if variant=="missing-stub" and name=="current/read-launcher/fetch-read-tools.ps1":continue
            if name in LEGACY and variant!="legacy":
                b=(stub/pathlib.PurePosixPath(name).name).read_bytes()
                if variant=="bad-stub" and name.endswith(".ps1"):b=b"throw 'not the pinned inert stub'\n"
            elif name==".portable":b=b""
            elif name=="BUILD-INFO.json":b=json.dumps(info,separators=(",",":")).encode()
            elif name in pe_names:b=pe()
            else:b=b"test-only placeholder, never execute"
            z.writestr(name,b)
        if variant!="legacy":
            for p in sorted(bundle.rglob("*")):
                if p.is_file():z.write(p,BUNDLE+p.relative_to(bundle).as_posix())
            for p in sorted(policy.rglob("*")):
                if p.is_file():
                    if variant=="tampered-policy" and p.name=="catalog.json":z.writestr(POLICY+p.relative_to(policy).as_posix(),p.read_bytes()+b" ")
                    else:z.write(p,POLICY+p.relative_to(policy).as_posix())
            if variant=="smuggled-source":z.writestr(BUNDLE+"fixture.jar",b"never admitted as runtime")
        if variant=="residual-server":z.writestr("current/read-tools/bin/Suwayomi-Server.jar",b"retired runtime marker, not actual jar")
        if variant=="retired-redo":z.writestr("current/reader-redo/retired.jar",b"retired runtime marker")
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--asset",type=pathlib.Path,required=True)
    parser.add_argument("--policy",type=pathlib.Path,required=True)
    parser.add_argument("--stage",type=pathlib.Path,required=True)
    parser.add_argument("--verifier",type=pathlib.Path,required=True)
    args=parser.parse_args()
    args.stage.mkdir()
    stub=args.stage/"stubs";stub.mkdir()
    subprocess.run(["javac","--release","21","-d",str(stub),str(BASE/"TsugiReadLauncher.java")],check=True)
    shutil.copyfile(BASE/"fetch-read-tools.ps1",stub/"fetch-read-tools.ps1")
    require(subprocess.run(["java","-cp",str(stub),"TsugiReadLauncher"],capture_output=True,timeout=10).returncode==78,"inert Java refusal")
    ps=subprocess.run(["pwsh","-NoProfile","-NonInteractive","-File",str(stub/"fetch-read-tools.ps1"),"-Destination",str(args.stage/"never")],capture_output=True,timeout=10)
    require(ps.returncode!=0 and not (args.stage/"never").exists(),"inert script refusal")
    from stage_native_reader_runtime import stage
    payload=args.stage/"current";payload.mkdir()
    stage(args.asset.resolve(),payload.resolve(),stub.resolve(),args.policy.resolve(),RUNTIME_PIN,POLICY_PIN,digest_file(stub/"TsugiReadLauncher.class"),digest_file(stub/"fetch-read-tools.ps1"))
    server_clean=inspect_jars(payload/"reader-mango")
    if not server_clean:print("BLOCKED: full legacy server implementation remains inside compatibility jar. Layout-only checks continue; production gate remains RED.",flush=True)
    source=(BASE.parents[1]/"packages/desktop/core/src/portable_package.rs").read_text(encoding="utf-8")
    # Backward admission checker is compiled from unchanged public 1.1.11 code,
    # not from a modified new validator. Dummy PE/font files mirror its own QA
    # fixture shape; actual reader artifact bytes are preserved and checked.
    for variant,old_ok,new_ok in [("legacy",True,True),("transition",True,True),
        ("missing-stub",False,False),("bad-stub",True,False),("residual-server",False,False),("retired-redo",True,False),("tampered-policy",True,False),("smuggled-source",True,False)]:
        path=args.stage/(variant+".zip");package(path,payload/"reader-mango",payload/"read-launcher",payload/"reader-policies",source,variant)
        with zipfile.ZipFile(path) as z:
            try:result=new_layout(z,stub,allow_fixture=True);accepted=True
            except (ValueError,KeyError) as e:result=str(e);accepted=False
            require(accepted==new_ok,"wrong new layout result "+variant+" "+result)
            # Every transition fixture is explicitly refused without fixture mode.
            if variant=="transition":
                try:new_layout(z,stub,allow_fixture=False);raise AssertionError("fixture incorrectly entered public policy")
                except ValueError:pass
        proc=subprocess.run([str(args.verifier),str(path),str(path.stat().st_size),digest_file(path),FIXTURE_COMMIT],capture_output=True,text=True,timeout=120)
        require((proc.returncode==0)==old_ok,"wrong old admission "+variant+" "+proc.stdout+" "+proc.stderr)
        print("PASS",variant,"old actual verifier",old_ok,"new fixture gate",new_ok,result,flush=True)
        if variant=="transition":
            print("EXACT_TRANSITION_QA_PACKAGE",path.stat().st_size,digest_file(path),flush=True)
            stage=subprocess.run([str(args.verifier),"--stage-probe",str(path),str(path.stat().st_size),digest_file(path),FIXTURE_COMMIT],capture_output=True,text=True,timeout=120)
            require(stage.returncode==0,"old actual immutable staging refused: "+stage.stderr)
            print("PASS old v1.1.11 immutable staging",stage.stdout.strip(),flush=True)
        path.unlink()
    print("PASS test-only transition layout. No production package generated.")
    require(server_clean,"independent no-legacy-server payload gate still RED")
if __name__=="__main__":main()

#!/usr/bin/env python3
"""Build only reviewed terminal-agent path adaptation and passive verifier.
No host/extension main is executed."""
import hashlib,json,os,pathlib,re,shutil,subprocess,sys,zipfile
archive,jdkRoot,out=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4])
here=pathlib.Path(__file__).parent
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
need(archive.stat().st_size==156089140 and sha(archive)=="d5564de3f3e5c625ca01ff5bf23ca7682c961872bc5b752086744c53e0a43480","exact prior thin artifact")
out.mkdir();work=out.parent/"agent-inputs";work.mkdir()
with zipfile.ZipFile(archive) as z:
    raw=z.read("manifest.json")
    need(hashlib.sha256(raw).hexdigest()=="0d2be3a6e02fa502dd963530d730f431f7405758a7f85952568572607e35e43b","exact prior thin manifest")
    m=json.loads(raw);rows={r["path"]:r for r in m["files"]}
    for n in m["classpath"]:
        need(re.fullmatch(r"host/[A-Za-z0-9._+-]+\.jar",n) is not None,"exact prior host path")
        p=work/n;p.parent.mkdir(exist_ok=True)
        p.write_bytes(z.read(n))
        need(sha(p)==rows[n]["sha256"],"exact prior dependency bytes")
with zipfile.ZipFile(work/"host/022-okhttp-jvm-5.5.0.jar") as z:
    for n,d in {"okhttp3/OkHttpClient.class":"ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999","okhttp3/OkHttpClient$Builder.class":"703750d9ac35775af7f138f2594706def33fec331cd45d9eec3d0fc51960d60b","okhttp3/Interceptor.class":"e249b7aadeaaef48ccf30cb78fba0ab62318b6af981d404cf1f82adff57ac793"}.items():
        need(z.namelist().count(n)==1 and hashlib.sha256(z.read(n)).hexdigest()==d,"terminal target byte equality")
tools=list(jdkRoot.rglob("bin/javac.exe"));need(len(tools)==1,"exact pinned compiler");tools=tools[0].parent
version=subprocess.run([str(tools/"java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
need("25.0.5.1" in version and "Zulu25.38+201-CA" in version,"exact approved compiler")
src=work/"src";src.mkdir();classes=work/"classes";classes.mkdir()
for name in ["TerminalAgent.java","TerminalHook.java","NestedTransport.java"]:
    p=here/"callback-java"/name;raw=p.read_bytes()
    if name=="TerminalAgent.java":
        need(raw.count(b'resolve("runtime.jar")')==1,"exact previous class origin pin")
        raw=raw.replace(b'resolve("runtime.jar")',b'resolve("022-okhttp-jvm-5.5.0.jar")')
    (src/name).write_bytes(raw)
cp=os.pathsep.join(str(work/n) for n in m["classpath"])
subprocess.run([str(tools/"javac.exe"),"--release","25","-cp",cp,"-d",str(classes),*sorted(str(p) for p in src.glob("*.java"))],check=True)
agentManifest=work/"agent-manifest";agentManifest.write_bytes(b"Premain-Class: lab.TerminalAgent\n\n")
p=out/"agent.jar";subprocess.run([str(tools/"jar.exe"),"cfm",str(p),str(agentManifest),"-C",str(classes),"."],check=True)
need(0<p.stat().st_size<=262144,"bounded exact agent")
with zipfile.ZipFile(p) as z:
    names={n for n in z.namelist() if n.endswith(".class")}
    need({"lab/TerminalAgent.class","lab/TerminalHook.class","lab/NestedTransport.class"}<=names and all(n.startswith(("lab/TerminalAgent","lab/TerminalHook","lab/NestedTransport")) for n in names),"exact terminal-only classes")
verifier=out/"verifier";verifier.mkdir()
subprocess.run([str(tools/"javac.exe"),"--release","21","-d",str(verifier),str(here/"callback-java/VerifyPassiveJar.java")],check=True)
need({x.name for x in verifier.iterdir()}=={"VerifyPassiveJar.class"},"passive verifier only")
receipts={"source":os.environ["GITHUB_SHA"],"reviewedTerminalSource":"dcc97d724f858b0a0d19666348113b58b6adcf16","reviewedPassiveSource":"94184ded45638c6daf0117b2c5b4f6376ae973c9","thinOriginalManifest":"0d2be3a6e02fa502dd963530d730f431f7405758a7f85952568572607e35e43b","agentSha256":sha(p),"verifierSha256":sha(verifier/"VerifyPassiveJar.class"),"targetClassSha256":"ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999","sourceHashes":[{"path":x.name,"sha256":sha(x)} for x in sorted(src.iterdir())]}
(out/"agent-verifier-receipt.json").write_text(json.dumps(receipts,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
print("CALLBACK_AGENT_AND_PASSIVE_STATIC",p.stat().st_size,receipts,flush=True)

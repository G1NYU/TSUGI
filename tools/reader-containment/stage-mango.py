"""Extract only the immutable accepted synthetic Mango fixture artifact."""
import hashlib, json, os, pathlib, re, stat, zipfile
archive=pathlib.Path(os.environ["TSUGI_MANGO_CONTAINED_ARCHIVE"])
assert archive.stat().st_size==201040810
with archive.open("rb") as f:assert hashlib.file_digest(f,"sha256").hexdigest()=="f873537c94347ada83899d583a3e63ef9c182a26a43b6c741393c3486fe7fb7f"
target=pathlib.Path(__file__).parent/"java-assets";target.mkdir()
with zipfile.ZipFile(archive) as z:
    seen=set();total=0
    for i in z.infolist():
        name=i.filename.rstrip("/")
        assert re.fullmatch(r"[A-Za-z0-9._+/-]+",name) and all(x not in ("",".","..") for x in name.split("/")) and name.casefold() not in seen
        seen.add(name.casefold())
        assert name.split("/")[0] in ("jre","host","licenses","fixture.jar","manifest.json")
        assert stat.S_IFMT(i.external_attr>>16) not in (stat.S_IFLNK,stat.S_IFCHR,stat.S_IFBLK,stat.S_IFIFO)
        total+=i.file_size
        assert total<=512*1024*1024 and i.file_size<=256*1024*1024
        p=target/name;assert p.resolve().is_relative_to(target.resolve())
        if i.is_dir():p.mkdir(parents=True,exist_ok=True)
        else:
            p.parent.mkdir(parents=True,exist_ok=True)
            with z.open(i) as src,p.open("xb") as dst:
                while data:=src.read(1024*1024):dst.write(data)
            assert p.stat().st_size==i.file_size
manifest=target/"manifest.json"
assert hashlib.sha256(manifest.read_bytes()).hexdigest()=="7e34503f0827d682373f64e2d561627b2f716ba9abfe6360ffb8a09602cbf212"
m=json.loads(manifest.read_bytes());assert m["revision"]=="bf76f3514c1385195b56f04f364afd60b74418f1" and len(m["files"])==256
actual={p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file()}
assert actual=={"manifest.json"}|{f["path"] for f in m["files"]}
for f in m["files"]:
    p=target/f["path"]
    with p.open("rb") as stream:assert p.stat().st_size==f["bytes"] and hashlib.file_digest(stream,"sha256").hexdigest()==f["sha256"]
assert {p.name for p in (target/"host").iterdir()}=={"tsugi-mango-pipe.jar","runtime.jar","bcprov.jar"}
print("Exact accepted synthetic artifact archive and 256 files independently verified")

# Add only the authored, same-run JVM agent and callback fixture. Existing
# source/runtime and accepted package bytes remain independently verified.
import subprocess,urllib.request
runtime=target/"host/runtime.jar"
assert hashlib.file_digest(runtime.open("rb"),"sha256").hexdigest()=="a9cb40d2fea9b380a6c23be3ee5382c5b8079cfc19729d0505d4eeb969360f43"
with zipfile.ZipFile(runtime) as z:
    for name,digest in {"okhttp3/OkHttpClient.class":"ba7949f4655214d706791a12e0061c231250d43174781ac8e727f5c46435f999","okhttp3/OkHttpClient$Builder.class":"703750d9ac35775af7f138f2594706def33fec331cd45d9eec3d0fc51960d60b","okhttp3/Interceptor.class":"e249b7aadeaaef48ccf30cb78fba0ab62318b6af981d404cf1f82adff57ac793"}.items():
        assert z.namelist().count(name)==1 and hashlib.sha256(z.read(name)).hexdigest()==digest
modules=subprocess.check_output([str(target/"jre/bin/java.exe"),"--list-modules"],text=True)
assert "java.instrument@" in modules and "java.base@25.0.5.1" in modules
base=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-nested-compiler";base.mkdir()
jd=base/"jdk.zip"
with urllib.request.urlopen("https://cdn.azul.com/zulu/bin/zulu25.38.201-ca-jdk25.0.5.1-win_x64.zip",timeout=120) as a,jd.open("xb") as b:
    h=hashlib.sha256();count=0
    while chunk:=a.read(1024*1024):
        count+=len(chunk);assert count<=230212748;h.update(chunk);b.write(chunk)
assert count==230212748 and h.hexdigest()=="01c1c4cfe8c0e04a22a46d3cd1ddd18b9db9fb2a1b0a88ffd90e0aa57420845e"
jdkdir=base/"jdk";jdkdir.mkdir()
with zipfile.ZipFile(jd) as z:
    for i in z.infolist():
        assert (jdkdir/i.filename).resolve().is_relative_to(jdkdir.resolve()) and ((i.external_attr>>16)&0o170000)!=0o120000
    z.extractall(jdkdir)
js=list(jdkdir.rglob("bin/javac.exe"));assert len(js)==1
jdk=js[0].parent.parent
version=subprocess.run([str(jdk/"bin/java.exe"),"-version"],capture_output=True,text=True,check=True).stderr
assert "25.0.5.1" in version and "Zulu25.38+201-CA" in version
# Passive exact method descriptors/bytecode witness; no runtime class loading.
disasm=subprocess.check_output([str(jdk/"bin/javap.exe"),"-p","-s","-c","-cp",str(runtime),"okhttp3.OkHttpClient"],text=True)
lines=disasm.splitlines()
matches=[i for i,line in enumerate(lines) if "newCall(okhttp3.Request)" in line]
assert matches
for i in matches:print("\\n".join(lines[i:i+17]))
classes=base/"classes";classes.mkdir()
src=pathlib.Path(__file__).parent/"nested-java"
assert {p.name for p in src.iterdir()}=={"TerminalAgent.java","TerminalHook.java","NestedMain.java","NestedTransport.java","NoSocket.java"}
subprocess.run([str(jdk/"bin/javac.exe"),"--release","25","-cp",str(runtime),"-d",str(classes),*sorted(str(p) for p in src.glob("*.java"))],check=True)
agent_manifest=base/"agent-manifest";agent_manifest.write_text("Premain-Class: lab.TerminalAgent\n\n",encoding="ascii")
agent=target/"host/agent.jar"
subprocess.run([str(jdk/"bin/jar.exe"),"cfm",str(agent),str(agent_manifest),"-C",str(classes),"."],check=True)
assert 0<agent.stat().st_size<262144
agent_sha=hashlib.file_digest(agent.open("rb"),"sha256").hexdigest()
m["original_manifest_sha256"]="7e34503f0827d682373f64e2d561627b2f716ba9abfe6360ffb8a09602cbf212"
m["authored_nested_fixture"]=True
m["files"].append({"path":"host/agent.jar","bytes":agent.stat().st_size,"sha256":agent_sha})
manifest.write_text(json.dumps(m,separators=(",",":"),sort_keys=True),encoding="utf-8")
assert len(m["files"])==257
print("Exact authored agent",agent_sha,"manifest",hashlib.sha256(manifest.read_bytes()).hexdigest())

#!/usr/bin/env python3
"""Pair byte-exact platform-independent, source-built thin JARs with pinned Windows JRE."""
import hashlib,json,os,pathlib,re,shutil,subprocess,sys,zipfile
archive,project,windowsRuntime=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4])
expected=sys.argv[4]
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
need(re.fullmatch(r"[a-f0-9]{64}",expected) and sha(archive)==expected,"transfer archive digest")
project.mkdir()
with zipfile.ZipFile(archive) as z:
    seen=set()
    for i in z.infolist():
        path=i.filename
        need(path.casefold() not in seen and not path.startswith("/") and "\\" not in path and ":" not in path and all(p not in ("",".","..") for p in path.rstrip("/").split("/")) and (project/path).resolve().is_relative_to(project),"unsafe transfer archive path")
        seen.add(path.casefold())
        need(((i.external_attr>>16)&0o170000)!=0o120000,"unexpected symlink")
    z.extractall(project)
bundle=project/"thin-authored-bundle"
mf=bundle/"manifest.json";old=sha(mf);m=json.loads(mf.read_bytes())
p=m["provenance"]
need(p["sourceCommit"]=="787a51b5af56231e61ab87ddb1e61fa705f6465f" and p["linuxWitnessSha256"]=="09cb90c75b737543642cde50b6069d9d4c3505cb4587bcd2a0ce9040c97cc1d3" and p["linuxManifestSha256"]=="086e71742602f24aa42e2dd504eb37753dbed034697a393030f214eec62351e2","prior source provenance")
need(p["classpathHeaderSha256"]==sha(project/"thin_classpath.hpp") and p["lockedInputReceiptSha256"]==sha(project/"locked-inputs.json"),"compiled classpath/lock receipt integrity")
listed={f["path"] for f in m["files"]}
need(len(listed)==len(m["files"]) and listed=={f.relative_to(bundle).as_posix() for f in bundle.rglob("*") if f.is_file() and f!=mf},"exact transfer file inventory")
for f in m["files"]:need((bundle/f["path"]).stat().st_size==f["bytes"] and sha(bundle/f["path"])==f["sha256"],"transfer input file digest")
need(set(m["classpath"])=={n for n in listed if n.startswith("host/") and n.endswith(".jar")} and len(m["classpath"])==len(set(m["classpath"])),"exact compiled classpath")
need(not (bundle/"jre").exists(),"no transferred foreign runtime")
shutil.copytree(windowsRuntime/"jre",bundle/"jre")
m["provenance"]["linuxTransferArchiveSha256"]=expected
m["provenance"]["linuxTransferManifestSha256"]=old
m["files"]=[{"path":f.relative_to(bundle).as_posix(),"bytes":f.stat().st_size,"sha256":sha(f)} for f in sorted(bundle.rglob("*"),key=lambda p:p.as_posix()) if f.is_file() and f!=mf]
mf.write_bytes(json.dumps(m,separators=(",",":"),sort_keys=True).encode())
env={**os.environ,"TSUGI_MANGO_PIPE_BUNDLE":str(bundle),"TSUGI_MANGO_PIPE_MANIFEST_SHA256":sha(mf)}
subprocess.run([sys.executable,str(project/"verify-thin-authored.py")],env=env,check=True)
runs=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-mango-pipe-runs"
need(not list(runs.rglob("*.jar")),"fixture wrote executable JAR under writable data")
for row in m["files"]:need(sha(bundle/row["path"])==row["sha256"],"fixture mutated immutable input")
print("JAR_ONLY_NEGATIVE_APK_DYNAMIC_LOAD_AND_NO_WRITABLE_JARS_GREEN",flush=True)
print("MINIMAL_SOURCE_AUTHORED_FIXTURE_GREEN",sha(mf),flush=True)

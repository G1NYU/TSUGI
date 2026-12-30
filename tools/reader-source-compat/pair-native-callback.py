#!/usr/bin/env python3
"""Pair strict rebuilt native-only callback host with proven Windows JRE bytes.
Static assembly only. Signed authored JAR is separate; never launch publisher."""
import hashlib,json,os,pathlib,re,shutil,sys,zipfile
transfer,original,output=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4])
expected=sys.argv[4]
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
need(re.fullmatch(r"[a-f0-9]{64}",expected) and sha(transfer)==expected,"same-run exact source transfer hash")
need(original.stat().st_size==156089140 and sha(original)=="d5564de3f3e5c625ca01ff5bf23ca7682c961872bc5b752086744c53e0a43480","exact previously proven Windows runtime")
output.mkdir();work=output.parent/"thin-callback-transfer";work.mkdir()
with zipfile.ZipFile(transfer) as z:
    seen=set()
    for i in z.infolist():
        n=i.filename
        need(n.casefold() not in seen and not n.startswith("/") and "\\" not in n and ":" not in n and all(p not in ("",".","..") for p in n.rstrip("/").split("/")) and (work/n).resolve().is_relative_to(work),"safe unique transfer entry")
        seen.add(n.casefold());need(((i.external_attr>>16)&0o170000)!=0o120000,"unexpected symlink")
    z.extractall(work)
source=work/"thin-native-runtime"
mf=source/"manifest.json";old=sha(mf);m=json.loads(mf.read_bytes())
p=m["provenance"]
need(p["sourceCommit"]==os.environ["GITHUB_SHA"] and p["linuxWitnessSha256"]=="09cb90c75b737543642cde50b6069d9d4c3505cb4587bcd2a0ce9040c97cc1d3","exact source provenance")
need(p["classpathHeaderSha256"]==sha(work/"thin_classpath.hpp") and p["lockedInputReceiptSha256"]==sha(work/"locked-inputs.json"),"exact classpath/lock receipt")
need(m["launch"]=={"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"},"fixed native launch metadata")
listed={f["path"] for f in m["files"]}
need(len(listed)==len(m["files"]) and listed=={f.relative_to(source).as_posix() for f in source.rglob("*") if f.is_file() and f!=mf},"exact source transfer inventory")
for f in m["files"]:need((source/f["path"]).stat().st_size==f["bytes"] and sha(source/f["path"])==f["sha256"],"exact source transfer file")
need(len(m["classpath"])==80 and len(set(m["classpath"]))==80 and set(m["classpath"])=={n for n in listed if n.startswith("host/") and n.endswith(".jar")},"fixed all-JAR classpath")
need("host/runtime.jar" not in listed and "fixture.jar" not in listed and "host/verifier/VerifyPassiveJar.class" in listed,"no fat runtime/publisher")
runtime=output/"reader-mango";shutil.copytree(source,runtime)
# Reuse original Windows JRE files byte-for-byte, not a second SDK or
# arbitrary platform dependency. Every original JRE row independently verified.
with zipfile.ZipFile(original) as z:
    raw=z.read("manifest.json")
    need(hashlib.sha256(raw).hexdigest()=="0d2be3a6e02fa502dd963530d730f431f7405758a7f85952568572607e35e43b","approved Windows manifest")
    jre=[f for f in json.loads(raw)["files"] if f["path"].startswith("jre/")]
    need(len(jre)==249,"exact JRE file count")
    for f in jre:
        dest=runtime/f["path"];dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_bytes(z.read(f["path"]))
        need(dest.stat().st_size==f["bytes"] and sha(dest)==f["sha256"],"exact JRE file")
m["provenance"]["linuxTransferArchiveSha256"]=expected
m["provenance"]["linuxTransferManifestSha256"]=old
m["files"]=[{"path":f.relative_to(runtime).as_posix(),"bytes":f.stat().st_size,"sha256":sha(f)} for f in sorted(runtime.rglob("*"),key=lambda x:x.as_posix()) if f.is_file() and f!=(runtime/"manifest.json")]
mf=runtime/"manifest.json";mf.write_bytes(json.dumps(m,separators=(",",":"),sort_keys=True).encode())
fixture=output/"authored-lab";fixture.mkdir()
shutil.copyfile(work/"authored-fixture.jar",fixture/"authored-fixture.jar")
r=json.loads((work/"authored-fixture-receipt.json").read_bytes())
need(r["authoredOnly"] is True and r["networkExecution"] is False and r["runtimeManifestSha256"]==old and r["fixtureSha256"]==sha(fixture/"authored-fixture.jar"),"separate signed authored source receipt")
r["runtimeManifestSha256"]=sha(mf)
(fixture/"authored-fixture-receipt.json").write_text(json.dumps(r,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
proof=output/"proof";proof.mkdir()
for name in ["thin_classpath.hpp","dependency-audit.json","source-inventory.json","locked-inputs.json","callback-overlay-receipt.json","agent-verifier-receipt.json"]:shutil.copyfile(work/name,proof/name)
print("CALLBACK_SOURCE_OWNED_THIN_STATIC_WINDOWS",sha(mf),len(m["files"]),"no source in runtime; separate authored fixture",r,flush=True)

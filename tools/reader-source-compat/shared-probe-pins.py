#!/usr/bin/env python3
"""Generate native test pins only after full exact final bundle and probe receipt verification."""
import hashlib, json, pathlib, sys, re, base64
runtime,probe,output=map(pathlib.Path,sys.argv[1:4])
expected_manifest,expected_probe=sys.argv[4:6]
def digest(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
def row(path,root):
    return {"path":path.relative_to(root).as_posix(),"bytes":path.stat().st_size,"sha256":digest(path)}
def validate(row):
    rel=row["path"]
    need(re.fullmatch(r"[A-Za-z0-9._+/-]{1,240}",rel) and all(c not in ("",".","..") for c in rel.split("/")) and re.fullmatch(r"[a-f0-9]{64}",row["sha256"]) and isinstance(row["bytes"],int) and 0<=row["bytes"]<=256*1024*1024,"exact safe native row")
def emit(rows):
    for x in rows:validate(x)
    return ",".join('{L"%s",%dull,"%s"}'%(x["path"],x["bytes"],x["sha256"]) for x in rows)
mf=runtime/"manifest.json"
need(digest(mf)==expected_manifest,"exact final manifest")
m=json.loads(mf.read_bytes());rows=m["files"]
need("launch" in m and m["launch"]=={"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"},"exact production launch schema")
for x in rows:validate(x);need(row(runtime/x["path"],runtime)==x,"exact runtime row")
listed={x["path"] for x in rows}
need(len(listed)==len(rows) and listed=={p.relative_to(runtime).as_posix() for p in runtime.rglob("*") if p.is_file() and p!=mf},"exact runtime inventory")
cp=m["classpath"]
need(len(cp)==len(set(cp)) and set(cp)=={p for p in listed if p.startswith("host/") and p.endswith(".jar")} and "host/agent.jar" in listed and "host/verifier/VerifyPassiveJar.class" in listed and "fixture.jar" not in listed and "host/runtime.jar" not in listed,"exact production thin classpath")
p=probe/"probe.jar"
need(digest(p)==expected_probe and {x.name for x in probe.iterdir()}=={"probe.jar"},"exact authored probe")
generation="g-"+base64.b32encode(bytes.fromhex(expected_manifest)).decode("ascii").lower().rstrip("=")
output.write_text("""#pragma once
namespace shared_probe_pins {
using tsugi_reader_lab::ManifestEntry;
constexpr const wchar_t* generation=L"%s";
constexpr const char* manifest_sha="%s";
const wchar_t* classpath[]={%s};
inline std::vector<ManifestEntry> runtime_manifest(){return {%s};}
inline std::vector<ManifestEntry> probe_manifest(){return {%s};}
}
"""%(generation,expected_manifest,",".join('L"%s"'%p for p in cp),emit(rows+[row(mf,runtime)]),emit([row(p,probe)])),encoding="ascii")

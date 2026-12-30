#!/usr/bin/env python3
"""Stage a package-owned authoritative license sibling without changing runtime pin.
Invokes the separately tested notice-only overlay in a disposable temporary
copy, verifies that no runtime code/data changed, then retains only corrected
SBOM, notices and source provenance. Never stage a duplicate runtime."""
import argparse,hashlib,json,pathlib,re,shutil,subprocess,sys,tempfile
HERE=pathlib.Path(__file__).parent
def need(ok,msg):
    if not ok:raise ValueError(msg)
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def rows(m):return {f["path"]:f for f in m["files"]}
p=argparse.ArgumentParser()
p.add_argument("--research-only",action="store_true",required=True)
p.add_argument("--runtime",type=pathlib.Path,required=True)
p.add_argument("--runtime-manifest-sha256",required=True)
p.add_argument("--evidence-commit",required=True)
p.add_argument("--output",type=pathlib.Path,required=True)
a=p.parse_args()
runtime=a.runtime.resolve();out=a.output.resolve()
need(not out.exists() and not out.is_relative_to(runtime),"fresh package-owned license sibling")
need(re.fullmatch(r"[a-f0-9]{64}",a.runtime_manifest_sha256) and sha(runtime/"manifest.json")==a.runtime_manifest_sha256,"exact native runtime pin")
need(a.evidence_commit=="a41ba23c62c2a919d87af98b60eef99102fc1736","exact reviewed provenance source commit")
m=json.loads((runtime/"manifest.json").read_bytes());before=rows(m)
need(len(before)==len(m["files"]) and "licenses/sbom.json" in before,"original exact SBOM")
with tempfile.TemporaryDirectory(prefix="tsugi-notice-overlay-") as tmp:
    stage=pathlib.Path(tmp)/"enhanced"
    subprocess.run([sys.executable,str(HERE/"stage-notices.py"),"--research-only","--input",str(runtime),"--manifest-sha256",a.runtime_manifest_sha256,"--output",str(stage)],check=True)
    revised=json.loads((stage/"manifest.json").read_bytes());after=rows(revised)
    need(before.keys()<=after.keys() and set(revised)==set(m),"no removed runtime file")
    need({k for k in before if before[k]!=after[k]}=={"licenses/sbom.json"},"only original SBOM evidence changes")
    need(all(revised[k]==m[k] for k in m if k!="files"),"unchanged runtime launch/classpath/provenance")
    added=set(after)-set(before)
    need(added and all(n.startswith("licenses/review/") for n in added),"only new reviewed notices")
    out.mkdir()
    shutil.copyfile(stage/"licenses/sbom.json",out/"sbom.json")
    shutil.copytree(stage/"licenses/review",out/"review")
    # Corrected SBOM overrides an older POM declaration evidence file only.
    # It does not replace the exact runtime or any classpath/JRE binary.
    note=("TSUGI Reader authoritative license evidence for exact native runtime.\n"
          "Use reader-licenses/sbom.json in place of reader-mango/licenses/sbom.json for license declarations.\n"
          "Runtime bytes, manifest, executable pin and classpath are unchanged.\n"
          "The original POM-derived SBOM remains in the immutable runtime as historical evidence.\n"
          "See review/SOURCE-PROVENANCE.md and review/evidence.json for source/notice and corresponding-source details.\n"
          "Research-only package preparation: no publication or legal clearance.\n")
    (out/"NOTICE.txt").write_text(note,encoding="utf-8",newline="\n")
    corrected=json.loads((out/"sbom.json").read_bytes())
    need(not any(l.get("license",{}).get("name")=="NOASSERTION" for c in corrected["components"] for l in c.get("licenses",[])),"corrected declarations complete")
    files=[{"path":f.relative_to(out).as_posix(),"bytes":f.stat().st_size,"sha256":sha(f)} for f in sorted(out.rglob("*"),key=lambda x:x.as_posix()) if f.is_file()]
    need(all(not f["path"].endswith((".jar",".class",".dll",".exe")) for f in files),"no runtime/publisher executable in notice sibling")
    manifest={"schema":1,"runtime_manifest_sha256":a.runtime_manifest_sha256,"review_source_commit":a.evidence_commit,"role":"authoritative-license-evidence-only","supersedes":{"runtime_path":"licenses/sbom.json","runtime_sha256":before["licenses/sbom.json"]["sha256"],"replacement_path":"sbom.json","replacement_sha256":sha(out/"sbom.json")},"files":files,"research_only":True}
    mf=out/"manifest.json";mf.write_bytes(json.dumps(manifest,separators=(",",":"),sort_keys=True).encode())
need(sha(runtime/"manifest.json")==a.runtime_manifest_sha256 and sha(runtime/"licenses/sbom.json")==before["licenses/sbom.json"]["sha256"],"runtime unchanged")
print("PACKAGE_LICENSE_SIBLING",sha(mf),len(files),sum(f["bytes"] for f in files),"runtime",a.runtime_manifest_sha256,flush=True)

#!/usr/bin/env python3
"""Add reviewed license evidence to a *new* research staging directory.
Never mutate a previously admitted runtime. Distribution remains blocked by
explicit evidence limitations; final manifest must be independently reviewed."""
import argparse,hashlib,json,pathlib,shutil,zipfile
HERE=pathlib.Path(__file__).parent
def need(ok,msg):
    if not ok:raise ValueError(msg)
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def git_blob(b):
    return hashlib.sha1(("blob "+str(len(b))+"\0").encode()+b).hexdigest()
parser=argparse.ArgumentParser()
parser.add_argument("--research-only",action="store_true",required=True)
parser.add_argument("--input",type=pathlib.Path,required=True)
parser.add_argument("--manifest-sha256",required=True)
parser.add_argument("--output",type=pathlib.Path,required=True)
a=parser.parse_args()
src=a.input.resolve();dst=a.output.resolve()
need(not dst.exists() and not dst.is_relative_to(src),"distinct new stage required")
manifest_path=src/"manifest.json"
need(sha(manifest_path)==a.manifest_sha256,"exact prior manifest")
m=json.loads(manifest_path.read_bytes());listed={}
for f in m["files"]:
    n=f["path"];p=src/n
    need(p.resolve().is_relative_to(src) and not p.is_symlink() and p.is_file() and n not in listed and p.stat().st_size==f["bytes"] and sha(p)==f["sha256"],"exact input file identity")
    listed[n]=f
need(set(listed)=={p.relative_to(src).as_posix() for p in src.rglob("*") if p.is_file() and p!=manifest_path},"no extra files")
evidence=json.loads((HERE/"evidence.json").read_bytes());need(evidence["releaseBlocked"] is True,"review is not publication approval")
targets={e["sha256"]:e for e in evidence["declarations"]};need(len(targets)==14,"exact 14 dependency review")
paths={f["sha256"]:f["path"] for f in m["files"] if f["path"] in m["classpath"]}
need(targets.keys()<=paths.keys(),"review only exact dependency binaries")
shutil.copytree(src,dst)
out=dst/"licenses/review";out.mkdir()
shutil.copyfile(HERE/"evidence.json",out/"evidence.json")
prov=json.loads((HERE/evidence["provenanceEvidence"]).read_bytes())
need(prov["releaseBlocked"] is True,"research-only provenance evidence")
prov_out=out/"provenance";prov_out.mkdir()
shutil.copyfile(HERE/evidence["provenanceEvidence"],prov_out/"evidence.json")
for n in prov["android"]["licenseSources"]:
    p=HERE/"provenance"/n["filename"]
    need(sha(p)==n["sha256"],"exact AOSP source notice hash")
    shutil.copyfile(p,prov_out/n["filename"])
removed=HERE/"provenance/android-removed-classes.txt"
removed_names=removed.read_text().splitlines()
need(sha(removed)==prov["android"]["removedClassListSha256"] and len(removed_names)==len(set(removed_names))==1649 and all(n.endswith(".class") for n in removed_names),"exact source filtering recipe")
shutil.copyfile(removed,prov_out/removed.name)
for name in ["verify_android_subset.py","verify_jcef_source_match.py"]:
    shutil.copyfile(HERE/"provenance"/name,prov_out/name)
shutil.copyfile(HERE/"SOURCE-PROVENANCE.md",out/"SOURCE-PROVENANCE.md")
for n in evidence["noticeSources"]:
    p=HERE/"notices"/n["filename"];raw=p.read_bytes()
    need(git_blob(raw)==n["blob"],"exact upstream license blob")
    (out/n["filename"]).write_bytes(raw)
android=next(r for r in evidence["declarations"] if r["coordinate"].startswith("com.github.Suwayomi:"))
with zipfile.ZipFile(dst/paths[android["sha256"]]) as z:
    for n in evidence["moreEvidence"]["androidNotices"]:
        raw=z.read(n["jarEntry"])
        need(len(raw)==n["bytes"] and hashlib.sha256(raw).hexdigest()==n["sha256"],"exact embedded Android notice")
        (out/("android-"+pathlib.PurePosixPath(n["jarEntry"]).name)).write_bytes(raw)
# Original JARs, original embedded notices and source licenses stay intact.
sbom=dst/"licenses/sbom.json";b=json.loads(sbom.read_bytes());seen=set()
for c in b["components"]:
    digest=next((x["content"] for x in c.get("hashes",[]) if x["alg"]=="SHA-256"),None)
    if digest in targets:
        row=targets[digest];seen.add(digest)
        # Exact identified SPDX expressions only; mixed source/provenance
        # review cases retain explicit non-publication status.
        if row["status"]=="identified":c["licenses"]=[{"expression":row["license"]}]
        else:c["licenses"]=[{"license":{"name":row["license"]+" (exact mixed-source provenance and notices included)"}}]
        c.setdefault("properties",[]).extend([{"name":"tsugi:licenseEvidence","value":row["proof"]},{"name":"tsugi:licenseReviewStatus","value":row["status"]}])
need(seen==targets.keys(),"all 14 reviewed dependency components")
sbom.write_text(json.dumps(b,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
mf=dst/"manifest.json"
m["files"]=[{"path":p.relative_to(dst).as_posix(),"bytes":p.stat().st_size,"sha256":sha(p)} for p in sorted(dst.rglob("*"),key=lambda p:p.as_posix()) if p.is_file() and p!=mf]
mf.write_bytes(json.dumps(m,separators=(",",":"),sort_keys=True).encode())
need(all(sha(dst/p)==digest for digest,p in paths.items()),"all immutable runtime JARs unchanged")
print("NOTICE_OVERLAY_RESEARCH_ONLY",sha(mf),"14 classified; residual provenance/notice gaps addressed; no release approval")

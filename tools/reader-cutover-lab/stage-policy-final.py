#!/usr/bin/env python3
"""Stage exact expanded reviewed policy catalog for private integrated package."""
import hashlib,json,pathlib,re,subprocess,sys
repo=pathlib.Path(sys.argv[1]).resolve();out=pathlib.Path(sys.argv[2]).resolve()
commit="3988e3451464d430574943640a93e15915d86d97"
base="packages/desktop/reader-policies/"
assert subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()==commit
def read(n):return subprocess.check_output(["git","-C",str(repo),"show",commit+":"+base+n])
raw=read("catalog.json")
assert hashlib.sha256(raw).hexdigest()=="912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3"
d=json.loads(raw);assert d["schema"]==1 and len(d["entries"])==14 and sum(len(e["source_ids"]) for e in d["entries"])==15
out.mkdir();(out/"catalog.json").write_bytes(raw);(out/"manifests").mkdir()
for e in d["entries"]:
 h=e["manifest_sha256"];n=e["manifest_path"]
 assert re.fullmatch(r"[a-f0-9]{64}",h) and n=="manifests/"+h+".json"
 b=read(n);assert hashlib.sha256(b).hexdigest()==h
 (out/n).write_bytes(b)
 print("EXACT_POLICY",e["package"],h,flush=True)
print("EXACT_EXPANDED_POLICY_14_PACKAGES_15_IDS_DYNAMIC_MEDIA_REQUIRES_NATIVE_CONSENT_NO_RELEASE")

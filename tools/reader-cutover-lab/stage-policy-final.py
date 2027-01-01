#!/usr/bin/env python3
"""Stage exact expanded reviewed policy catalog for private integrated package."""
import hashlib,json,pathlib,re,subprocess,sys
repo=pathlib.Path(sys.argv[1]).resolve();out=pathlib.Path(sys.argv[2]).resolve()
family=len(sys.argv)==5 and sys.argv[3]=="--family-candidate" and re.fullmatch(r"[a-f0-9]{40}",sys.argv[4])
assert len(sys.argv)==3 or family
commit=sys.argv[4] if family else "3988e3451464d430574943640a93e15915d86d97"
base="packages/desktop/reader-policies/"
assert subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()==commit
def read(n):return subprocess.check_output(["git","-C",str(repo),"show",commit+":"+base+n])
raw=read("catalog.json")
assert hashlib.sha256(raw).hexdigest()==("6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472" if family else "912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3")
d=json.loads(raw);assert d["schema"]==1 and len(d["entries"])==(115 if family else 14) and sum(len(e["source_ids"]) for e in d["entries"])==(116 if family else 15)
out.mkdir();(out/"catalog.json").write_bytes(raw);(out/"manifests").mkdir()
for e in d["entries"]:
 h=e["manifest_sha256"];n=e["manifest_path"]
 assert re.fullmatch(r"[a-f0-9]{64}",h) and n=="manifests/"+h+".json"
 b=read(n);assert hashlib.sha256(b).hexdigest()==h
 (out/n).write_bytes(b)
 print("EXACT_POLICY",e["package"],h,flush=True)
print("EXACT_FAMILY_POLICY_115_PACKAGES_116_IDS_DYNAMIC_MEDIA_REQUIRES_NATIVE_CONSENT_NO_RELEASE" if family else "EXACT_EXPANDED_POLICY_14_PACKAGES_15_IDS_DYNAMIC_MEDIA_REQUIRES_NATIVE_CONSENT_NO_RELEASE")

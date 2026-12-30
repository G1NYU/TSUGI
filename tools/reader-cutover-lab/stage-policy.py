#!/usr/bin/env python3
"""Stage exact metadata-only reviewed source policy catalog for private QA."""
import hashlib,json,pathlib,re,subprocess,sys
repo=pathlib.Path(sys.argv[1]).resolve();out=pathlib.Path(sys.argv[2]).resolve()
commit="d0b72ac8614f450f5c1fd35eabe7fc612425bbe4"
base="packages/desktop/reader-policies/"
assert subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()==commit
def read(n):return subprocess.check_output(["git","-C",str(repo),"show",commit+":"+base+n])
raw=read("catalog.json")
assert hashlib.sha256(raw).hexdigest()=="d84d7b46b124093917af21b061c67185eeaf4cd54dd6df94f2541cca1c7e1056"
d=json.loads(raw);assert d["schema"]==1 and len(d["entries"])==4
out.mkdir();(out/"catalog.json").write_bytes(raw);(out/"manifests").mkdir()
for e in d["entries"]:
 h=e["manifest_sha256"];n=e["manifest_path"]
 assert re.fullmatch(r"[a-f0-9]{64}",h) and n=="manifests/"+h+".json"
 b=read(n);assert hashlib.sha256(b).hexdigest()==h
 (out/n).write_bytes(b)
 print("EXACT_POLICY",e["package"],h,flush=True)
print("POLICY_METADATA_ONLY_PRIVATE_QA_NOT_RELEASE")

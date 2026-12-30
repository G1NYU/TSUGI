#!/usr/bin/env python3
"""Verify the exact source-owned subset without executing Android code."""
import hashlib,pathlib,sys,zipfile
here=pathlib.Path(__file__).parent
a,b=map(pathlib.Path,sys.argv[1:3])
def sha(p):
 with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
assert sha(a)=="2f0e6e4ec44e95beefe0c041541afcec4f55f8b964b33599a987efb6e972f990"
assert sha(b)=="2743be4f4c9ba50f8c86ccc0769e5be5246542488b34e6085a2574ca8ac303e3"
def rows(p):
 with zipfile.ZipFile(p) as z:
  names=[i.filename for i in z.infolist() if not i.is_dir()]
  assert len(names)==len(set(names))
  return {n:hashlib.sha256(z.read(n)).hexdigest() for n in names}
x,y=rows(a),rows(b)
removed=(here/"android-removed-classes.txt")
assert sha(removed)=="36f1d0baf92252bc6adc2281a0b95ecaeb67b26472e07ee71a48734a728ad6ed"
assert set(x)-set(y)==set(removed.read_text().splitlines()) and not set(y)-set(x)
assert len(x)==12353 and len(y)==10704 and all(x[n]==y[n] for n in y)
assert all(n.endswith(".class") for n in set(x)-set(y))
print("AOSP_API30_EXACT_SUBSET",len(y),"unchanged entries;",len(x)-len(y),"removed classes")

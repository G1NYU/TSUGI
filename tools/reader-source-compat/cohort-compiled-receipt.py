"""Produce a local exact compiled-fixture inventory AFTER required producer gates.
The future QA workflow must verify same-run GitHub artifact metadata/digest before extraction.
"""
import hashlib,json,pathlib,re,stat,sys
root=pathlib.Path(sys.argv[1]).resolve(); source,tree,marker,run,attempt=sys.argv[2:]
assert all(re.fullmatch(r'[a-f0-9]{40}',x) for x in (source,tree,marker)) and re.fullmatch(r'[0-9]+',run) and re.fullmatch(r'[0-9]+',attempt)
ALLOWED_DLLS=frozenset()  # Existing selected QA copied and ran the EXE alone.
files=[]
for p in sorted(root.iterdir()):
    st=p.lstat()
    assert stat.S_ISREG(st.st_mode) and not getattr(st,'st_file_attributes',0)&0x400
    assert p.name=='tsugi_core_test.exe' or p.name in ALLOWED_DLLS
    files.append({'name':p.name,'size':st.st_size,'sha256':hashlib.file_digest(p.open('rb'),'sha256').hexdigest()})
assert len(files)>0 and sum(f['name']=='tsugi_core_test.exe' for f in files)==1 and len({f['name'].lower() for f in files})==len(files)
receipt={'format':1,'source':source,'tree':tree,'marker':marker,'run':run,'run_attempt':attempt,'negativeTestsPassed':True,'files':files}
data=(json.dumps(receipt,sort_keys=True,indent=2)+'\n').encode()
with (root/'compiled-receipt.json').open('xb') as f:f.write(data)
print(hashlib.sha256(data).hexdigest())

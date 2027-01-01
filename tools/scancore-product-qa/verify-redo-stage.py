#!/usr/bin/env python3
"""Independent same-run Redo package graph/receipt/source provenance check."""
import hashlib,json,os,pathlib,re,sys,subprocess,zipfile
root=pathlib.Path(sys.argv[1]);pin=sys.argv[2]
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
mf=root/'reader-redo-source/PACKAGE-MANIFEST.json'
need(re.fullmatch(r'[0-9a-f]{64}',pin) and sha(mf)==pin,'same-run manifest')
r=json.loads((root/'REDO-RECEIPT.json').read_bytes())
need(r['source_commit']==os.environ['REDO_PRODUCER_COMMIT'] and str(r['run'])==os.environ['REDO_PRODUCER_RUN'] and r['upstream']=='e933e8844f9bfd5d0efa8371e13fa2ecc0dbfbf0' and r['runtime_manifest_sha256']=='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' and r['redo_manifest_sha256']==pin and r['external_source_session'] is False and r['legacy_server_download'] is False,'exact producer receipt')
m=json.loads(mf.read_bytes());need(m['revision']==r['upstream'],'upstream revision')
runtime=root/'reader-redo'
actual={p.relative_to(runtime).as_posix() for p in runtime.rglob('*') if p.is_file()}
expected={row['path'] for row in m['files']}
need(actual==expected and len(expected)==len(m['files']),'exact JAR inventory')
for row in m['files']:
    p=runtime/row['path']
    need(not p.is_symlink() and p.stat().st_nlink==1 and p.stat().st_size==row['bytes'] and sha(p)==row['sha256'],'exact JAR bytes')
notices=root/'reader-redo-source';wanted={'kotatsu-redo-upstream.zip','tsugi-redo-host-source.zip','LICENSE','SOURCE.txt','PACKAGE-MANIFEST.json'}
seen=set()
for line in (notices/'SHA256SUMS.txt').read_text(encoding='utf-8-sig').splitlines():
    match=re.fullmatch(r'([0-9a-f]{64})  (.+)',line)
    need(match and match[2] in wanted and match[2] not in seen and sha(notices/match[2])==match[1],'exact source notice digest')
    seen.add(match[2])
need(seen==wanted and {p.name for p in notices.iterdir()}==wanted|{'SHA256SUMS.txt'},'exact source notices')
# Corresponding source zip must carry the actual identical final host inputs.
source_paths=['LICENSE','packages/desktop/scripts/read-runtime/redo','packages/desktop/scripts/read-runtime/redo-host','packages/desktop/scripts/read-runtime/redo-package','packages/desktop/scripts/stage-redo-candidate.ps1']
tracked=subprocess.check_output(['git','ls-tree','-r','--name-only','HEAD','--',*source_paths],text=True).splitlines()
with zipfile.ZipFile(notices/'tsugi-redo-host-source.zip') as archive:
    actual={x.filename for x in archive.infolist() if not x.is_dir()}
    need(actual==set(tracked),'exact complete archived host source inventory')
    for path in tracked:
        need(archive.read(path)==subprocess.check_output(['git','show','HEAD:'+path]),'host source differs from final product')
need(all(p.name not in ('runtime.jar','Suwayomi-Server.jar','java.exe') for p in runtime.rglob('*') if p.is_file()),'no duplicate legacy JVM')
print('EXACT_SAME_RUN_REDO',pin)

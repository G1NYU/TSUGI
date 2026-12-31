"""Stage the exact independently accepted, source-owned Redo artifact.
No Java execution or network; the producer already verified the shared JRE."""
import hashlib, json, pathlib, re, stat, sys, zipfile
archive, dest, expected_size, expected_sha, manifest_sha, producer, run = sys.argv[1:]
archive,dest=pathlib.Path(archive),pathlib.Path(dest)
def need(x,msg):
    if not x: raise ValueError(msg)
def sha(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
# Keep the accepted predecessor available to the isolated inventory comparator,
# while admitting only the exact independently verified refresh for new packages.
pins={
    ('d28e5336ced1f844158520d434bb5781af17a388','52813513725','17365926','6c252334ef5556abc43bf7e41097187b5948179905a3d057963407758dce8a12','5e2d7f8eb3c59399cfc0e836bc6614c62065d7465a0451058af2fe214b72f15f'):'d036a84e907d3a01751ba5cfd1606d65b163d703',
    ('8ccf555372b4611820a946aaf929179ce88f9c18','52964438822','17979067','05e87b5621e0c69972001909f2a5735a5bae039e4566f9008aaa705c1af6a8c2','676918f7396eb92e1308cb61c4c068928a00fbcd9ea8d5effcc9418463deea4a'):'e933e8844f9bfd5d0efa8371e13fa2ecc0dbfbf0',
    ('dde4d9b00875fb3a5b703ed9d3220377a3e82ee8','53033828476','17987354','de6ceaebaa44686fc540d1283b4e34df9a17a07fea2dc4c50498709c9d49a240','34d3eb1f4907556424351c291bab6b57a6a8276a4618549dad45b1307c54aa92'):'e933e8844f9bfd5d0efa8371e13fa2ecc0dbfbf0',
}
revision=pins.get((producer,run,expected_size,expected_sha,manifest_sha))
need(revision is not None,'exact accepted Redo producer pin')
need(archive.stat().st_size==int(expected_size) and sha(archive)==expected_sha,'exact Redo artifact')
need(not (dest/'reader-redo').exists() and not (dest/'reader-redo-source').exists(),'fresh Redo roots')
with zipfile.ZipFile(archive) as z:
    seen=set();total=0
    for row in z.infolist():
        rel=row.filename.rstrip('/')
        parts=rel.split('/')
        need((parts[0] in ('reader-redo','reader-redo-source') or rel=='REDO-RECEIPT.json') and not re.search(r'[\\:]|[\x00-\x1f]',rel) and all(c not in ('','.','..') for c in parts) and rel.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),'exact safe Redo path')
        seen.add(rel.casefold());total+=row.file_size
        need(total<=512*1024*1024 and len(seen)<=2048,'bounded Redo archive')
    z.extractall(dest)
mf=dest/'reader-redo-source/PACKAGE-MANIFEST.json'
need(sha(mf)==manifest_sha,'exact shared JVM Redo manifest')
receipt=json.loads((dest/'REDO-RECEIPT.json').read_bytes())
need(receipt['source_commit']==producer and str(receipt['run'])==run and receipt['upstream']==revision and receipt['runtime_manifest_sha256']=='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345' and receipt['redo_manifest_sha256']==manifest_sha and receipt['external_source_session'] is False and receipt['legacy_server_download'] is False,'exact independent Redo proof receipt')
m=json.loads(mf.read_bytes())
need(m['revision']==revision,'exact source revision')
expected={r['path'] for r in m['files']}
need(len(expected)==len(m['files']) and expected=={p.relative_to(dest/'reader-redo').as_posix() for p in (dest/'reader-redo').rglob('*') if p.is_file()},'exact Redo JAR inventory')
for row in m['files']:
    p=dest/'reader-redo'/row['path']
    need(p.stat().st_size==row['bytes'] and sha(p)==row['sha256'],'exact Redo JAR bytes')
notices=dest/'reader-redo-source'
expected_notices={'kotatsu-redo-upstream.zip','tsugi-redo-host-source.zip','LICENSE','SOURCE.txt','PACKAGE-MANIFEST.json'}
seen=set()
for line in (notices/'SHA256SUMS.txt').read_text(encoding='utf-8-sig').splitlines():
    match=re.fullmatch(r'([0-9a-f]{64})  (.+)',line)
    need(match and match[2] in expected_notices and match[2] not in seen,'exact source notice digest row')
    seen.add(match[2]);need(sha(notices/match[2])==match[1],'exact corresponding source')
need(seen==expected_notices and {p.name for p in notices.iterdir()}==expected_notices|{'SHA256SUMS.txt'},'exact corresponding source inventory')
need(all(p.name not in ('runtime.jar','Suwayomi-Server.jar','java.exe') for p in dest.joinpath('reader-redo').rglob('*') if p.is_file()),'no duplicated legacy server or JRE')
print('EXACT_REDO_SHARED_RUNTIME_ARTIFACT_STAGED')

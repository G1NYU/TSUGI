"""Read the exact approved private package bytes; no package rebuild or mutation."""
import pathlib, sys, hashlib, zipfile, stat, json, re
outer, dest = map(pathlib.Path,sys.argv[1:])
def need(ok,msg):
    if not ok: raise ValueError(msg)
def sha(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
need(outer.stat().st_size==753000984 and sha(outer)=='92c7233df47dc77b09b2bf665a6b43367e544b0063359026d568d4dbe7542f54','exact early outer artifact')
dest.mkdir()
names={'Tsugi-windows-x64.zip','Tsugi-windows-x64-setup.exe','SHA256SUMS.txt','NATIVE-READER-PACKAGE-RECEIPT.json','PACKAGE-INPUTS-INFO.json','PACKAGE-RECOVERY-INFO.json','NATIVE-READER-BUILD-RECEIPT.json','MACHINE-HELPER-INFO.json'}
with zipfile.ZipFile(outer) as z:
    rows=z.infolist()
    need(len(rows)==len(names) and {r.filename for r in rows}==names and all(r.file_size>0 and not stat.S_ISLNK(r.external_attr>>16) for r in rows),'exact outer artifact inventory')
    z.extractall(dest)
sums={}
for line in (dest/'SHA256SUMS.txt').read_text(encoding='utf-8-sig').splitlines():
    m=re.fullmatch(r'([0-9a-f]{64})  (Tsugi-windows-x64(?:-setup\.exe|\.zip))',line)
    need(m and m[2] not in sums,'exact checksum row')
    sums[m[2]]=m[1]
need(sums=={'Tsugi-windows-x64.zip':'8dd3df0fd2eb7cd6e488dc51e8d252878a4adb3c2a1a261ebc3b1520f15b65c5','Tsugi-windows-x64-setup.exe':'bcba39e045e7056e26bb62da8179196ee451e98496f8fd4ac339f056ae8e5e2e'},'exact canonical checksum pins')
for f,h in sums.items(): need(sha(dest/f)==h,'exact inner '+f)
zip_path=dest/'Tsugi-windows-x64.zip'
need(zip_path.stat().st_size==379164569,'exact portable size')
receipt=json.loads((dest/'PACKAGE-INPUTS-INFO.json').read_bytes())
need(receipt['repository']=='G1NYU/TSUGI' and receipt['commit']=='5fb4758c4229792da80754ab63f764571a0b7f90' and str(receipt['run'])=='52836706360' and receipt['ref']=='refs/heads/research/tsugi-1.1.12-test','exact package-origin receipt')
root=dest/'portable'
with zipfile.ZipFile(zip_path) as z:
    seen=set();total=0
    for row in z.infolist():
        rel=row.filename.rstrip('/')
        parts=rel.split('/')
        need(rel and not re.search(r'[\\:]|[\x00-\x1f]',rel) and all(c not in ('','.','..') and not c.endswith((' ','.')) for c in parts) and rel.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),'safe exact portable path')
        seen.add(rel.casefold());total+=row.file_size
        need(total<=1024*1024*1024 and len(seen)<=4096,'bounded portable extraction')
    z.extractall(root)
info=json.loads((root/'BUILD-INFO.json').read_bytes())
need(info['repository']=='G1NYU/TSUGI' and info['commit']=='5fb4758c4229792da80754ab63f764571a0b7f90' and str(info['run_id'])=='52836706360' and info['ref']=='refs/heads/research/tsugi-1.1.12-test' and info['releaseVersion']=='1.1.12' and info['edition']=='kai' and info['distribution']=='tsugi','exact real portable build identity')
need((root/'.portable').is_file() and not (root/'data').exists(),'fresh isolated portable profile')
need(sha(root/'current/Tsugi.exe')=='68b01477412bd0caf062d519d11c369f9a8d4ce747339bd6830bd5a6a44e93d2','exact canonical executable')
print('EXACT_PREVIOUS_PACKAGE_OUTER_AND_INNER_PORTABLE_VERIFIED')

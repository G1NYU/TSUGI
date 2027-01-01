"""Private authored Windows QA preparation; exact archive and override, no execution."""
import argparse,hashlib,json,stat,zipfile
from pathlib import Path,PurePosixPath
ROOT=Path(__file__).resolve().parent
def need(v,m):
    if not v:raise RuntimeError(m)
def sha(b):return hashlib.sha256(b).hexdigest()
def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def plain(p):
    i=p.lstat();need(stat.S_ISREG(i.st_mode) and not p.is_symlink() and i.st_nlink==1 and not (getattr(i,'st_file_attributes',0)&0x400),'ordinary single-link file required');return i
def exact(s):
    p=PurePosixPath(s);need(str(p)==s and len(s)<=250 and not p.is_absolute() and '\\' not in s and all(x not in ('.','..') and not x.endswith((' ','.')) for x in p.parts),'unsafe stage path');return p
def create(stage,r,b):
    need(len(b)==r['bytes'] and sha(b)==r['sha256'],'exact input bytes')
    dest=stage.joinpath(*exact(r['stagePath']).parts);dest.parent.mkdir(parents=True,exist_ok=True)
    with dest.open('xb') as f:f.write(b)
    need(plain(dest).st_size==r['bytes'] and digest(dest)==r['sha256'],'staged bytes changed')
def stage(archive,override,out):
    expected=ROOT/'WINDOWS-INPUTS.json'
    need(digest(expected)=='a392b52cf22958fd65e4c3734fbd72efae2b6f931ff57dfd249333f584dcfe5b','exact manifest')
    m=json.loads(expected.read_text('utf-8'));r=m['runtime']
    need(plain(archive).st_size==r['bytes'] and digest(archive)==r['sha256'],'exact official Windows archive')
    need(not out.exists() and out.parent.is_dir(),'fresh separate output root')
    out.mkdir();target=out/'contained-stage';target.mkdir()
    files={x['archivePath']:x for x in m['stageFiles']};excluded={x['path']:x for x in m['excludedNonMangaFiles']}
    rows=list(files.values())+[m[k] for k in ('terminalOverride','signedFixture','probeClass')]
    need(len({exact(x['stagePath']).as_posix().casefold() for x in rows})==len(rows)==242,'duplicate or missing stage file')
    with zipfile.ZipFile(archive) as z:
        need(len(z.infolist())==303 and z.testzip() is None,'invalid archive');seen=set()
        for i in z.infolist():
            n=i.filename;need(n.startswith('scancore-extensions-runtime/') and not i.flag_bits&1 and not '\\' in n,'invalid original entry')
            if i.is_dir():continue
            need(stat.S_IFMT(i.external_attr>>16) in (0,stat.S_IFREG) and n not in seen and (n in files or n in excluded),'unknown/special archive file');seen.add(n)
            b=z.read(i)
            if n in files:create(target,files[n],b)
            else:need(len(b)==excluded[n]['bytes'] and sha(b)==excluded[n]['sha256'],'exact excluded file')
        need(seen==set(files)|set(excluded),'incomplete archive')
    for k,path in [('terminalOverride',override),('signedFixture',ROOT/'testext.jar'),('probeClass',ROOT/'qa-classes/ContainedScancoreProbe.class')]:
        plain(path);create(target,m[k],path.read_bytes())
    for x in rows:
        p=target/x['stagePath'];need(plain(p).st_size==x['bytes'] and digest(p)==x['sha256'],'exact final stage bytes')
    need({p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}=={x['stagePath'] for x in rows},'exact final stage file set')
    tsv=''.join(f"{x['stagePath']}\t{x['bytes']}\t{x['sha256']}\n" for x in sorted(rows,key=lambda x:x['stagePath'])).encode('ascii')
    need(sha(tsv)=='c3e2cf8f14a6dd3551258ecbbfddde5e6a47d6c92b5654f0802a2fd6fb829991','exact final manifest')
    (out/'contained-manifest.tsv').write_bytes(tsv)
    print(json.dumps({'fixture_only':True,'files':len(rows),'bytes':sum(x['bytes'] for x in rows),'manifest_sha256':sha(tsv),'no_execution':True},sort_keys=True))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('archive',type=Path);p.add_argument('override',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
    stage(a.archive.resolve(),a.override.resolve(),a.output.resolve())

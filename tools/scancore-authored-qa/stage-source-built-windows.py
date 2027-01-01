"""Private authored Windows QA preparation; exact canonical derived runtime, no execution."""
import argparse,hashlib,json,re,stat,shutil
from pathlib import Path,PurePosixPath
RUNTIME_MANIFEST_SHA='8dee952623f2d722cd248f97e8919a603d0761cdfc907b1bb0312649f76c8037'
FIXTURE_SHA='f028755cf2978da0ed92565e23412e235bc06cccbd0e721717c3e49d7bafcb2c'
PROBE_SHA='caa24638ae9611855a1fa63a753cfb74ff71f2cc5604919b7dc1e31bd4fcdd48'
CONTAINED_SHA='5b82a0540e2b8014cf744e60f6bc46439b2b4d864f171d983c81b49d292839cf'
def need(v,m):
    if not v:raise RuntimeError(m)
def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def plain(p,folder=False):
    i=p.lstat();need(not p.is_symlink() and not(getattr(i,'st_file_attributes',0)&0x400) and (stat.S_ISDIR(i.st_mode) if folder else stat.S_ISREG(i.st_mode) and i.st_nlink==1),'ordinary single-link stage input');return i
def exact(s):
    p=PurePosixPath(s);need(str(p)==s and len(s)<=250 and not p.is_absolute() and '\\' not in s and ':' not in s and all(x not in ('.','..') and not x.endswith((' ','.')) for x in p.parts),'unsafe stage path');return p
def verify(p,n,h):
    need(plain(p).st_size==n and digest(p)==h,'exact stage input bytes')
def stage(runtime,fixture,probe,out):
    need(not out.exists() and out.parent.is_dir(),'fresh separate stage output root')
    plain(runtime,True);mf=runtime/'runtime-manifest.json'
    need(plain(mf).st_size<=65536 and digest(mf)==RUNTIME_MANIFEST_SHA,'exact source-derived runtime manifest')
    m=json.loads(mf.read_bytes())
    need(m['runtimeKind']=='scancore-tsugi-v2' and m['brokerWire']=='tsugi-native-broker-v1' and m['target']=='windows-x64' and len(m['files'])==246 and len(m['classpath'])==62,'exact source-derived runtime contract')
    need(set(m['classpath'])=={x['path'] for x in m['files'] if x['path'].startswith('host/')} and not any(x in m['classpath'] for x in ('host/api.jar','host/core.jar','host/desktop.jar','host/okhttp-jvm-5.5.0.jar')) and set((m['hostApiJar'],m['hostCoreJar'],m['hostDesktopJar'],m['okhttpJar']))=={'host/tsugi-scancore-api.jar','host/tsugi-scancore-core.jar','host/tsugi-scancore-desktop.jar','host/tsugi-okhttp.jar'},'exact complete module classpath')
    rows=[(exact(x['path']).as_posix(),x['bytes'],x['sha256']) for x in m['files']]
    need(len({p.casefold() for p,_,_ in rows})==246,'casefold source-derived identities')
    actual=set()
    for p in runtime.rglob('*'):
        if p.is_dir():plain(p,True);continue
        plain(p);actual.add(p.relative_to(runtime).as_posix())
    need(actual=={p for p,_,_ in rows}|{'runtime-manifest.json'},'exact runtime cohort')
    rows.append(('runtime-manifest.json',plain(mf).st_size,RUNTIME_MANIFEST_SHA))
    sources={p:runtime/p for p,_,_ in rows}
    rows.extend([('fixture/testext.jar',8108,FIXTURE_SHA),('qa-classes/ContainedScancoreProbe.class',5355,PROBE_SHA)])
    sources.update({'fixture/testext.jar':fixture,'qa-classes/ContainedScancoreProbe.class':probe})
    need(len(rows)==249 and len({p.casefold() for p,_,_ in rows})==249 and not any(p.endswith('terminal-override.jar') for p,_,_ in rows),'exact no-overlay stage cohort')
    tsv=''.join(f'{p}\t{n}\t{h}\n' for p,n,h in sorted(rows)).encode('ascii')
    need(hashlib.sha256(tsv).hexdigest()==CONTAINED_SHA,'exact final native stage manifest')
    out.mkdir();target=out/'contained-stage';target.mkdir()
    for p,n,h in rows:
        src=sources[p];verify(src,n,h);dst=target/p;dst.parent.mkdir(parents=True,exist_ok=True)
        with src.open('rb') as r,dst.open('xb') as w:shutil.copyfileobj(r,w)
        verify(dst,n,h)
    need({p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}==set(sources),'exact staged file cohort')
    (out/'contained-manifest.tsv').write_bytes(tsv)
    print(json.dumps({'fixture_only':True,'files':len(rows),'bytes':sum(x[1] for x in rows),'manifest_sha256':CONTAINED_SHA,'source_derived_manifest_sha256':RUNTIME_MANIFEST_SHA,'no_execution':True},sort_keys=True))
if __name__=='__main__':
    p=argparse.ArgumentParser()
    for n in ('runtime','fixture','probe','output'):p.add_argument(n,type=Path)
    a=p.parse_args();stage(a.runtime.resolve(),a.fixture.resolve(),a.probe.resolve(),a.output.resolve())

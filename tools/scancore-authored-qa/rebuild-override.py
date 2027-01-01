"""Reproduce exact private fixture terminal JAR from official Windows source-class bytes. No provider traffic."""
from pathlib import Path
import argparse,hashlib,zipfile,json,os,subprocess
ROOT=Path(__file__).resolve().parent
def sha(b):return hashlib.sha256(b).hexdigest()
def need(x,m):
    if not x:raise RuntimeError(m)
def build(archive,work,java):
    mf=ROOT/'WINDOWS-INPUTS.json'
    need(sha(mf.read_bytes())=='a392b52cf22958fd65e4c3734fbd72efae2b6f931ff57dfd249333f584dcfe5b','exact manifest')
    m=json.loads(mf.read_text());a=archive.read_bytes()
    need(len(a)==m['runtime']['bytes'] and sha(a)==m['runtime']['sha256'],'exact Windows publisher archive')
    need(not work.exists(),'fresh override output');work.mkdir()
    host=work/'host';host.mkdir();compiler=work/'compile';compiler.mkdir()
    with zipfile.ZipFile(archive) as z:
        for r in m['stageFiles']:
            if not r['stagePath'].startswith('host/'):continue
            b=z.read(r['archivePath']);need(len(b)==r['bytes'] and sha(b)==r['sha256'],'exact compiler dependency')
            with (host/Path(r['stagePath']).name).open('xb') as f:f.write(b)
    source=ROOT/'comparator/PatchRuntime.java'
    need(sha(source.read_bytes())=='91b3e3031012995b1f3bbd6dfd6e70fa7fb4874157e638b30d92e2d875fecbfd','exact authored transformer source')
    cp=os.pathsep.join(str(p) for p in sorted(host.glob('*.jar')))
    subprocess.run([java,'com.sun.tools.javac.Main','-source','17','-target','17','-cp',cp,'-d',str(compiler),str(source)],check=True,timeout=60)
    patch=work/'patched'
    subprocess.run([java,'-cp',str(compiler)+os.pathsep+cp,'com.tsugi.fixture.broker.PatchRuntime',str(host),str(patch)],check=True,timeout=60)
    expected={i['entry']:i for i in m['terminalOverride']['entries']}
    parts={}
    for d in [patch,ROOT/'authored-classes']:
        for p in d.rglob('*.class'):
            rel=p.relative_to(d).as_posix();need(rel in expected and rel not in parts,'unknown compiled class')
            b=p.read_bytes();r=expected[rel];need(len(b)==r['bytes'] and sha(b)==r['sha256'],'exact transformed/authored class hash')
            parts[rel]=b
    need(set(parts)==set(expected),'exact class cohort')
    dest=work/'terminal-override.jar'
    with zipfile.ZipFile(dest,'w',compression=zipfile.ZIP_STORED) as z:
        for p,b in sorted(parts.items()):
            i=zipfile.ZipInfo(p,(1980,1,1,0,0,0));i.create_system=0;i.external_attr=0x20
            z.writestr(i,b)
    need(dest.stat().st_size==m['terminalOverride']['bytes'] and sha(dest.read_bytes())==m['terminalOverride']['sha256'],'exact deterministic override JAR')
    print('EXACT PRIVATE FIXTURE OVERRIDE',sha(dest.read_bytes()))
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('archive',type=Path);a.add_argument('work',type=Path);a.add_argument('java');r=a.parse_args()
    build(r.archive.resolve(),r.work.resolve(),r.java)

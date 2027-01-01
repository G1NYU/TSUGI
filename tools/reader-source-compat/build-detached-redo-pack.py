"""Read-only build experiment, exact upstream public source; never run parser code/tests."""
import hashlib,json,os,pathlib,re,shutil,subprocess,sys,tarfile,urllib.request,zipfile
P=pathlib.Path
SOURCE='84b9c53dc83c8cbd5d6dfccb488cf47f45262714'; TREE='df4d75a8865168da2a6455563fec4d3cc72038d9'
API='a35730df43b2cbca456f6d0b7d1434ac230ac8d3'; INVENTORY='0b83d8a56be873b03be0cf622cfd2cc633487cd17b38c9c95165281bef448c55'
JDK={'linux':('OpenJDK17U-jdk_x64_linux_hotspot_17.0.21.1_2.tar.gz',193630735,'0b0ac5eab6db6abaec68c9913bcddb31321e5da411c45073d520d9c125e6f7b4'),'win32':('OpenJDK17U-jdk_x64_windows_hotspot_17.0.21.1_2.zip',191150540,'eafba0944f777abdc74d5aad16049c9b5a1275b6ce99e2939ba9f7f3e6f08c87')}
GRADLE='8fad3d78296ca518113f3d29016617c7f9367dc005f932bd9d93bf45ba46072b'
def sha(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
def get(url,p,size,digest):
    # Exact official artifact bytes mandatory; no cache or verifier bypass.
    with urllib.request.urlopen(url,timeout=60) as r,p.open('xb') as f:
        total=0
        while (b:=r.read(1024*1024)):
            total+=len(b)
            if total>size: raise ValueError('oversize toolchain')
            f.write(b)
    if total!=size or sha(p)!=digest: raise ValueError('toolchain digest/size')
def run(cmd,cwd=None,env=None): return subprocess.check_output(cmd,cwd=cwd,env=env,text=True).strip()
def jar_info(p):
    names=set(); classes={}
    with zipfile.ZipFile(p) as z:
        if z.testzip() is not None: raise ValueError('jar crc')
        for i in z.infolist():
            n=i.filename
            if n in names or n.startswith('/') or '\\' in n or '..' in n.split('/'): raise ValueError('unexpected archive name')
            names.add(n)
            if not n.endswith('.class'): continue
            b=z.read(i)
            if b[:4]!=bytes.fromhex('cafebabe') or int.from_bytes(b[6:8],'big')>61: raise ValueError('non-Java17 class')
            classes[n]=hashlib.sha256(b).hexdigest()
    if not classes: raise ValueError('empty class archive')
    return classes,sorted(n for n in names if not n.endswith('/') and not n.endswith('.class'))
def plain_bundle_manifest(p,nonclasses):
    # Gradle 9 Jar adds the default manifest via its root copy spec.
    if nonclasses!=['META-INF/MANIFEST.MF']: raise ValueError('unexpected nonclass bundle payload')
    with zipfile.ZipFile(p) as z: manifest=z.read('META-INF/MANIFEST.MF')
    if manifest!=b'Manifest-Version: 1.0\r\n\r\n': raise ValueError('unexpected bundle manifest')
    return hashlib.sha256(manifest).hexdigest()
def verify(source,output):
    cp=list((source/'build/libs').glob('*-contract.jar')); bp=list((source/'build/libs').glob('*-bundle-classes.jar'))
    if len(cp)!=1 or len(bp)!=1: raise ValueError('missing/ambiguous jar')
    contract,bundle=cp[0],bp[0]; c,cn=jar_info(contract); b,bn=jar_info(bundle)
    prefix='org/koitharu/kotatsu/parsers/'
    if c.keys()&b.keys() or prefix+'ParsersBundle.class' not in c or prefix+'core/ParsersBundleImpl.class' not in b or prefix+'model/MangaParserSource.class' not in b: raise ValueError('contract/implementation split')
    manifest_sha=plain_bundle_manifest(bundle,bn)
    m=source/'build/parsersTests/sources-map.tsv'; rows=[line.split('\t')[:2] for line in m.read_text('utf-8').splitlines()]
    ordered=''.join('\t'.join(r)+'\n' for r in sorted(rows)); ids={r[0] for r in rows}
    if len(rows)!=1408 or len(ids)!=1408 or sum(r[1]=='1' for r in rows)!=390 or hashlib.sha256(ordered.encode()).hexdigest()!=INVENTORY: raise ValueError('inventory mismatch')
    for name,p in [('contract.jar',contract),('bundle-classes.jar',bundle)]:shutil.copyfile(p,output/name)
    return {'contract_sha256':sha(contract),'bundle_sha256':sha(bundle),'contract_classes':c,'bundle_classes':b,'bundle_manifest_sha256':manifest_sha,'contract_nonclass':cn,'inventory_sha256':INVENTORY,'source_count':1408,'broken_flag':390}
def main():
    source=P(sys.argv[1]).resolve(); work=P(sys.argv[2]).resolve(); work.mkdir(exist_ok=False)
    if run(['git','rev-parse','HEAD'],source)!=SOURCE or run(['git','rev-parse','HEAD^{tree}'],source)!=TREE or run(['git','rev-parse','HEAD:api/parsers-api-v2.txt'],source)!=API or run(['git','status','--porcelain'],source): raise ValueError('unexpected source tree')
    jdk,size,digest=JDK[sys.platform]; jp=work/jdk
    get('https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/'+jdk,jp,size,digest)
    g=work/'gradle.zip';get('https://services.gradle.org/distributions/gradle-9.0.0-bin.zip',g,134491514,GRADLE)
    # All extraction occurs only inside an exclusive temporary root, of exact digest-pinned official bytes.
    if sys.platform=='win32':
        with zipfile.ZipFile(jp) as z:z.extractall(work/'jdk')
    else:
        with tarfile.open(jp) as t:t.extractall(work/'jdk',filter='data')
    with zipfile.ZipFile(g) as z:z.extractall(work)
    java=list((work/'jdk').glob('*/bin/java'+('.exe' if sys.platform=='win32' else '')))
    if len(java)!=1: raise ValueError('unexpected JDK layout')
    env=os.environ.copy();env['JAVA_HOME']=str(java[0].parent.parent);env['GRADLE_USER_HOME']=str(work/'gradle-home');env['PATH']=str(java[0].parent)+os.pathsep+env['PATH']
    # Gradle CLI on Windows is a trusted .bat from hash-pinned distribution, invocation via cmd.exe.
    gradle=work/'gradle-9.0.0/bin'/('gradle.bat' if sys.platform=='win32' else 'gradle')
    if sys.platform=='linux':gradle.chmod(0o700) # ZIP extraction does not preserve the executable bit
    args=[str(gradle),'--no-daemon','--max-workers=2','--no-build-cache','--no-configuration-cache','-PparsersVersion=1798799917','-PparsersRevision=84b9c53dc8','clean','contractJar','parsersBundleJar','checkParsersApi']
    subprocess.run(args,cwd=source,env=env,check=True)
    first=work/'first';first.mkdir(); a=verify(source,first)
    subprocess.run(args+['--offline','--rerun-tasks'],cwd=source,env=env,check=True)
    second=work/'second';second.mkdir(); b=verify(source,second)
    if a!=b: raise ValueError('same-host reproducibility mismatch')
    dependencies={}
    cache=work/'gradle-home/caches/modules-2/files-2.1'
    for p in cache.rglob('*'):
        if p.is_file() and p.suffix in {'.jar','.pom','.module','.aar'}:dependencies[p.relative_to(cache).as_posix()]=sha(p)
    if not dependencies: raise ValueError('missing dependency receipt')
    (first/'receipt.json').write_text(json.dumps({'source':SOURCE,'tree':TREE,'api_blob':API,'jdk_sha256':digest,'gradle_sha256':GRADLE,'platform':sys.platform,'run_id':os.environ.get('GITHUB_RUN_ID'),'run_attempt':os.environ.get('GITHUB_RUN_ATTEMPT'),'workflow_sha':os.environ.get('GITHUB_SHA'),'same_host_reproduced':True,'dependency_receipt':dependencies,**a},sort_keys=True,indent=2)+'\n','utf-8')
if __name__=='__main__':main()

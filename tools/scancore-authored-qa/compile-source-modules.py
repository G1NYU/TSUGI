"""Private authored QA producer: exact published sources + compiler + deps, no provider calls.
Compile the reviewed source families, verify exact output bytes, then emit canonical class archive.
"""
import argparse,hashlib,os,pathlib,re,stat,subprocess,zipfile
ROOT=pathlib.Path(__file__).resolve().parent
RUNTIME_SHA="674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f"
COMPILER_SHA="7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd"
SOURCE_SHA="6a689c9eb4628268356fbbe41cceb78ff6279a9e7828c110d1756d9a1147b343"
CLASS_MANIFEST_SHA="b9c485abef5437f4378a99ce8290b4c360369c5120340213125725db034f2a36"
LOCKED_SHA="a76115c579ac6ea1c5900a4ab96e903dbf2ad32ff58ef2d60bedbd65a5d81ea7"
COMPILED_SHA="83abc8b86c06005f201edc6591d8efc6e1deccf3150d76f8de2534ab3e873683"
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def verify(p,n,d):
    st=p.lstat()
    need(stat.S_ISREG(st.st_mode) and not p.is_symlink() and not getattr(st,'st_file_attributes',0)&0x400 and st.st_size==n and digest(p)==d,'exact artifact '+p.name)
def rows(data):
    out={}
    for line in data.decode('ascii').splitlines():
        m=re.fullmatch(r'([a-f0-9]{64})  ([A-Za-z0-9_.$/+-]+)',line)
        need(m is not None,'manifest syntax')
        h,n=m.groups();p=pathlib.PurePosixPath(n)
        need(p.as_posix()==n and not p.is_absolute() and '..' not in p.parts and n not in out,'manifest path')
        out[n]=h
    return out
def inventory(z,cap):
    seen=set();files={};total=0
    for i in z.infolist():
        n=i.filename;p=pathlib.PurePosixPath(n.rstrip('/'))
        need(n and p.as_posix()==n.rstrip('/') and not p.is_absolute() and '..' not in p.parts and not '\\' in n and ':' not in n and not stat.S_ISLNK(i.external_attr>>16) and not i.flag_bits&1,'ordinary bounded archive entry')
        key=n.rstrip('/').casefold();need(key not in seen,'duplicate archive identity');seen.add(key);total+=i.file_size
        if not i.is_dir():files[n]=i
    need(total<=cap and z.testzip() is None,'archive bounds/CRC')
    return files
def put(path,body):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('xb') as f:f.write(body)
def run(java,compiler,work,name,args):
    cmd=[str(java),'-cp',str(compiler/'*'),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect',*map(str,args)]
    r=subprocess.run(cmd,cwd=work,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,check=False)
    # Compilers are exact trusted public code; retain local compiler diagnostic for these source-only builds.
    put(work/(name+'.log'),r.stdout)
    need(r.returncode==0,'source compile failed: '+name)
def canonical(dest,contents):
    with zipfile.ZipFile(dest,'x',compression=zipfile.ZIP_STORED,allowZip64=False) as z:
        for name,body in sorted(contents.items()):
            i=zipfile.ZipInfo(name,(1980,1,1,0,0,0));i.create_system=0;i.external_attr=0x20;i.compress_type=zipfile.ZIP_STORED
            z.writestr(i,body)
def main(a):
    verify(a.runtime,119765557,RUNTIME_SHA);verify(a.compiler,89733618,COMPILER_SHA);verify(a.source,326870,SOURCE_SHA)
    cm=(ROOT/'class-sha256.txt').read_bytes();lm=(ROOT/'dependency-sha256.txt').read_bytes()
    need(sha(cm)==CLASS_MANIFEST_SHA and sha(lm)==LOCKED_SHA,'exact compiled/dependency pins')
    locked=rows(lm);expected=rows(cm);need(len(locked)==62 and len(expected)==63,'exact dependency/class count')
    work=a.work.resolve();need(not work.exists() and work.parent.is_dir(),'fresh compiler root');work.mkdir()
    src=work/'source';lib=work/'lib';compiler=work/'compiler';compiled=work/'compiled'
    with zipfile.ZipFile(a.source) as z:
        files=inventory(z,16*1024*1024)
        need(len(files)==23,'exact source cohort')
        for n,i in files.items():put(src/n,z.read(i))
    with zipfile.ZipFile(a.runtime) as z:
        files=inventory(z,256*1024*1024);prefix='scancore-extensions-runtime/lib/host/'
        host={n[len(prefix):]:i for n,i in files.items() if n.startswith(prefix)}
        need(set(host)==set(locked) and len(z.infolist())==303,'exact publisher dependency cohort')
        for n,i in sorted(host.items()):
            body=z.read(i);need(sha(body)==locked[n],'exact dependency bytes');put(lib/n,body)
    with zipfile.ZipFile(a.compiler) as z:
        files=inventory(z,256*1024*1024)
        libs={n.split('/')[-1]:i for n,i in files.items() if re.fullmatch(r'kotlinc/lib/[A-Za-z0-9_.+-]+\.jar',n)}
        need('kotlin-compiler.jar' in libs and 'kotlin-serialization-compiler-plugin.jar' in libs and 10<=len(libs)<=100,'exact compiler library cohort')
        for n,i in sorted(libs.items()):put(compiler/n,z.read(i))
    java=a.java.resolve();need(java.is_file() and java.name.lower() in {'java','java.exe'},'explicit compiler JVM')
    v=subprocess.run([str(java),'-version'],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,check=True)
    need(re.search(rb'(?m)^openjdk version "21\.',v.stdout) is not None,'exact compiler Java major')
    put(work/'java-version.log',v.stdout)
    dep=[str(lib/n) for n in sorted(locked)];cp=lambda *items:os.pathsep.join(map(str,items))
    okhttp=compiled/'okhttp';api=compiled/'api';core=compiled/'core';desktop=compiled/'desktop'
    for folder in (okhttp,api,core,desktop):folder.mkdir(parents=True,exist_ok=False)
    s=src/'scancore/patched/host'
    c=src/'okhttp/patched'
    run(java,compiler,work,'okhttp',['-jvm-target','1.8','-module-name','okhttp','-Xfriend-paths='+str(lib/'okhttp-jvm-5.5.0.jar'),'-opt-in=okhttp3.internal.OkHttpInternalApi','-classpath',cp(*(lib/n for n in ('okhttp-jvm-5.5.0.jar','okio-jvm-3.18.2.jar','kotlin-stdlib-2.4.21.jar','kotlin-reflect-2.4.21.jar'))),'-d',okhttp,c/'RealCall.kt',c/'BrokeredTransport.kt'])
    run(java,compiler,work,'api',['-jvm-target','17','-module-name','scancore-host_api','-Xfriend-paths='+str(lib/'api.jar'),'-classpath',cp(okhttp,*dep),'-d',api,s/'api/src/main/kotlin/eu/kanade/tachiyomi/network/interceptor/CloudflareInterceptor.kt'])
    ccore=s/'core/src/main/kotlin/com/mediumdev/scancore/host'
    run(java,compiler,work,'core',['-jvm-target','17','-module-name','scancore-host_core','-Xfriend-paths='+str(lib/'core.jar'),'-Xplugin='+str(compiler/'kotlin-serialization-compiler-plugin.jar'),'-classpath',cp(okhttp,api,*dep),'-d',core,ccore/'ExtensionHost.kt',ccore/'Rpc.kt'])
    binder=s/'desktop/src/main/java/com/mediumdev/scancore/host/desktop/NativeBrokerTerminal.java'
    javac=subprocess.run([str(java),'-m','jdk.compiler/com.sun.tools.javac.Main','-proc:none','-source','17','-target','17','-cp',cp(okhttp,api,core,*dep),'-d',str(desktop),str(binder)],cwd=work,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,check=False)
    put(work/'binder.log',javac.stdout);need(javac.returncode==0,'source compile failed: binder')
    run(java,compiler,work,'desktop',['-jvm-target','17','-module-name','scancore-host_desktop','-Xfriend-paths='+str(lib/'desktop.jar'),'-classpath',cp(okhttp,api,core,desktop,*dep),'-d',desktop,s/'desktop/src/main/kotlin/com/mediumdev/scancore/host/desktop/Main.kt',s/'desktop/src/main/kotlin/com/mediumdev/scancore/host/desktop/ApkLoader.kt',s/'desktop/src/main/kotlin/com/mediumdev/scancore/host/desktop/BytecodeEditor.kt'])
    actual={p.relative_to(compiled).as_posix():p for p in compiled.rglob('*') if p.is_file()}
    need(set(actual)==set(expected),'exact compiled source output cohort')
    mismatches=[n for n,p in sorted(actual.items()) if digest(p)!=expected[n]]
    if mismatches:
        # Fixed names from the exact authored class manifest only; no raw compiler/source output.
        raise RuntimeError('Source class byte mismatch: '+','.join(mismatches))
    contents={n:p.read_bytes() for n,p in actual.items()};contents.update({'class-sha256.txt':cm,'dependency-sha256.txt':lm})
    canonical(a.output.resolve(),contents)
    verify(a.output.resolve(),385540,COMPILED_SHA)
    print('Exact source compile: 63 pinned class/module files, 62 pinned dependencies, canonical archive '+COMPILED_SHA)
if __name__=='__main__':
    p=argparse.ArgumentParser()
    for n in ('runtime','compiler','source','java','work','output'):p.add_argument(n,type=pathlib.Path)
    main(p.parse_args())

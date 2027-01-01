"""Private deterministic QA staging only. No upstream network or execution.
Merges source-compiled changed classfile families into four complete module
JARs, NEVER a second classpath overlay. Does not claim full upstream rebuild.
"""
import argparse, hashlib, io, json, os, pathlib, re, stat, struct, sys, zipfile, zlib
RUNTIME_SHA="674bd17fe9ec0b47826bb7a947b47d17e344bf382998770dd18a19160afed45f"
COMPILED_SHA="83abc8b86c06005f201edc6591d8efc6e1deccf3150d76f8de2534ab3e873683"
SOURCE_SHA="6a689c9eb4628268356fbbe41cceb78ff6279a9e7828c110d1756d9a1147b343"
HOST_PATCH="0947348865cf5107002f04895bffa99466ea129b7dcbdba168a3208dd8feabd1"
OKHTTP_PATCH="8b24f695953fccf647d48dbd16fe33043cb150cb3c63a38534404f662574669e"
COMPILER_SHA="7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd"
LOCKED_SHA="a76115c579ac6ea1c5900a4ab96e903dbf2ad32ff58ef2d60bedbd65a5d81ea7"
CLASS_MANIFEST_SHA="b9c485abef5437f4378a99ce8290b4c360369c5120340213125725db034f2a36"
MAPPING={
 "api":("api.jar","tsugi-scancore-api.jar","eu/kanade/tachiyomi/network/interceptor/",{"CloudflareInterceptor.kt"}),
 "core":("core.jar","tsugi-scancore-core.jar","com/mediumdev/scancore/host/",{"ExtensionHost.kt","Rpc.kt"}),
 "desktop":("desktop.jar","tsugi-scancore-desktop.jar","com/mediumdev/scancore/host/desktop/",{"Main.kt","NativeBrokerTerminal.java","ApkLoader.kt","BytecodeEditor.kt"}),
 "okhttp":("okhttp-jvm-5.5.0.jar","tsugi-okhttp.jar","okhttp3/internal/connection/",{"RealCall.kt","BrokeredTransport.kt"}),
}
def need(ok,msg):
 if not ok: raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def sha_file(p):
 h=hashlib.sha256()
 with p.open("rb") as f:
  for b in iter(lambda:f.read(1024*1024),b""):h.update(b)
 return h.hexdigest()
def verify(p,digest,size=None):need(p.is_file() and not p.is_symlink() and (size is None or p.stat().st_size==size) and sha_file(p)==digest,"exact input "+p.name)
def inventory(z,limit,casefold=False):
 seen=set();total=0
 for i in z.infolist():
  name=i.filename;p=pathlib.PurePosixPath(name)
  need(name and not p.is_absolute() and ".." not in p.parts and "\\" not in name and ":" not in name and all(x not in ("",".") for x in p.parts),"unsafe archive name")
  key=name.rstrip("/").casefold() if casefold else name.rstrip("/")
  need(key not in seen and not stat.S_ISLNK(i.external_attr>>16) and not i.flag_bits&1,"duplicate/link/encrypted archive entry")
  seen.add(key);total+=i.file_size
 need(total<=limit and z.testzip() is None,"archive CRC/bound")
 return {i.filename:i for i in z.infolist() if not i.is_dir()}
def parse_manifest(raw):
 out={}
 for line in raw.decode("ascii").splitlines():
  match=re.fullmatch(r"([0-9a-f]{64})  ([^\\\r\n]+)",line);need(match is not None,"manifest syntax")
  h,n=match.groups();need(n not in out,"manifest duplicate");out[n]=h
 return out
# Parse only the SourceFile attribute + actual internal name, not execute bytecode.
def class_source(data):
 f=io.BytesIO(data)
 def read(n):
  b=f.read(n);need(len(b)==n,"truncated class");return b
 def u(n):return int.from_bytes(read(n),"big")
 need(read(4)==b"\xca\xfe\xba\xbe","class magic");read(4)
 cp=[None]*u(2);i=1
 while i<len(cp):
  tag=u(1)
  if tag==1:cp[i]=("utf",read(u(2)))
  elif tag in (3,4):read(4)
  elif tag in (5,6):read(8);i+=1
  elif tag==7:cp[i]=("class",u(2))
  elif tag in (8,16,19,20):read(2)
  elif tag in (9,10,11,12,17,18):read(4)
  elif tag==15:read(3)
  else:raise ValueError("unrecognized constant pool")
  i+=1
 def utf(i):
  need(0<i<len(cp) and cp[i] is not None and cp[i][0]=="utf","constant pool utf")
  return cp[i][1]
 read(2);this=u(2);read(2);need(cp[this] and cp[this][0]=="class","class identity")
 name=utf(cp[this][1]).decode("utf-8")
 read(u(2)*2)
 def attrs(n):
  for _ in range(n):
   key=utf(u(2));length=u(4);need(length<=len(data),"attribute length");yield key,read(length)
 for _ in range(2):
  for _ in range(u(2)):
   read(6)
   for _ in attrs(u(2)):pass
 source=[]
 for key,b in attrs(u(2)):
  if key==b"SourceFile":
   need(len(b)==2,"SourceFile length");source.append(utf(int.from_bytes(b,"big")).decode("utf-8"))
 need(f.tell()==len(data) and len(source)<=1,"class trailing/duplicate source")
 return name+".class",source[0] if source else None
def relevant(path,data,package,sources):
 if not path.startswith(package) or "/" in path[len(package):] or not path.endswith(".class"):return False
 name,src=class_source(data)
 need(name==path,"class path/name mismatch")
 # Kotlin inlined Injekt TypeInfo.kt anonymous classes are generated
 # in Main.kt's exact class family; SourceFile names the inline origin.
 inline=(package=="com/mediumdev/scancore/host/desktop/" and src=="TypeInfo.kt" and re.fullmatch(r"MainKt\$setUp\$\$inlined\$addSingleton(?:Factory)?\$[1-9]\d*\.class",path[len(package):]))
 return src in sources or bool(inline)
def write_zip(path,rows):
 with zipfile.ZipFile(path,"w",compression=zipfile.ZIP_STORED,allowZip64=False) as out:
  for name,body in rows:
   zi=zipfile.ZipInfo(name,(1980,1,1,0,0,0));zi.create_system=0;zi.external_attr=0x20;zi.compress_type=zipfile.ZIP_STORED
   out.writestr(zi,body)
def merge_module(original,compiled,module,out):
 old,new,package,sources=MAPPING[module]
 with zipfile.ZipFile(io.BytesIO(original)) as z:
  index=inventory(z,128*1024*1024)
  need(not any(re.fullmatch(r"META-INF/[^/]+\.(SF|RSA|DSA|EC)",x,re.I) for x in index),"signed upstream module cannot be altered")
  baseline={n:z.read(n) for n in index}
 new_classes={n[len(module)+1:]:b for n,b in compiled.items() if n.startswith(module+"/") and n.endswith(".class")}
 if module=="desktop":
  # Source compilation of ApkLoader emits four TypeInfo.kt inline helpers
  # for the untouched CloudStream/Echo paths. Retain the publisher bytes;
  # require these exact compiled helpers to be byte-identical, never widen
  # the approved replacement family to unrelated inline classes.
  unchanged_inline={
   "ApkLoader$loadCloudStream$$inlined$get$1.class",
   "ApkLoader$loadCloudStream$lambda$0$$inlined$get$1.class",
   "ApkLoader$loadEcho$$inlined$get$1.class",
   "ApkLoader$loadEcho$lambda$0$$inlined$get$1.class",
  }
  for leaf in unchanged_inline:
   n=package+leaf
   need(n in new_classes and n in baseline and new_classes[n]==baseline[n] and class_source(new_classes[n])==(n,"TypeInfo.kt"),"exact unchanged ApkLoader inline helper")
   del new_classes[n]
 need(new_classes and all(relevant(n,b,package,sources) for n,b in new_classes.items()),"compiled source family "+module)
 changed_old={n for n,b in baseline.items() if relevant(n,b,package,sources)}
 need(changed_old and not(set(new_classes)&set(baseline)-changed_old),"class crosses original source family "+module)
 retained={n:b for n,b in baseline.items() if n not in changed_old}
 # Original full Kotlin module package mappings remain exact; source compiler
 # emitted partial .kotlin_module artifacts only belong in evidence, not release.
 result={**retained,**new_classes}
 order=[n for n in baseline if n in result]+sorted(set(result)-set(baseline))
 write_zip(out,[(n,result[n]) for n in order])
 with zipfile.ZipFile(out) as z:
  idx=inventory(z,128*1024*1024)
  need(set(idx)==set(result) and all(z.read(n)==b for n,b in result.items()),"reopened complete JAR mismatch")
 return {"module":module,"original":old,"replacement":new,"originalSha256":sha(original),"replacementSha256":sha_file(out),"preservedEntries":len(retained),"replaced":sorted(changed_old&set(new_classes)),"removed":sorted(changed_old-set(new_classes)),"added":sorted(set(new_classes)-set(baseline))}
def main():
 ap=argparse.ArgumentParser()
 for n in ("runtime","compiled","source","output"):ap.add_argument(n,type=pathlib.Path)
 a=ap.parse_args();verify(a.runtime,RUNTIME_SHA,119765557);verify(a.compiled,COMPILED_SHA,385540);verify(a.source,SOURCE_SHA,326870)
 need(not a.output.exists() and a.output.parent.is_dir(),"fresh stage output")
 a.output.mkdir()
 with zipfile.ZipFile(a.compiled) as z:
  idx=inventory(z,16*1024*1024,True)
  cm=z.read("class-sha256.txt");lm=z.read("dependency-sha256.txt")
  need(sha(cm)==CLASS_MANIFEST_SHA and sha(lm)==LOCKED_SHA,"manifest pin")
  need(set(idx)==set(parse_manifest(cm))|{"class-sha256.txt","dependency-sha256.txt"},"exact canonical compiled archive cohort")
  classes={n:z.read(n) for n in parse_manifest(cm)}
  need(len(classes)==63 and all(sha(b)==parse_manifest(cm)[n] for n,b in classes.items()),"exact compiled class manifest")
  locked=parse_manifest(lm);need(len(locked)==62,"dependency count")
 with zipfile.ZipFile(a.source) as z:
  inventory(z,16*1024*1024,True)
  need(sha(z.read("okhttp-source.patch"))==OKHTTP_PATCH and sha(z.read("scancore-source.patch"))==HOST_PATCH,"exact source patch files")
  license_files={n:z.read(n) for n in ("LICENSE-okhttp-Apache2.txt","LICENSE-scancore-GPL3.txt","LICENSE-MPL-2.0.txt")}
 out=a.output
 (out/"host").mkdir();(out/"jre").mkdir();(out/"licenses").mkdir()
 receipts=[]
 root="scancore-extensions-runtime/"
 with zipfile.ZipFile(a.runtime) as z:
  idx=inventory(z,256*1024*1024,True)
  need(len(z.infolist())==303 and all(n.startswith(root) for n in idx),"exact archive root/inventory")
  host={n[len(root+"lib/host/"):]:n for n in idx if n.startswith(root+"lib/host/")}
  need(set(host)==set(locked) and all(n.endswith(".jar") and "/" not in n for n in host),"exact host JAR set")
  renamed={old:new for old,new,_,_ in MAPPING.values()}
  for name in sorted(host):
   body=z.read(host[name]);need(sha(body)==locked[name],"host dependency pin "+name)
   changed=[m for m,x in MAPPING.items() if x[0]==name]
   dst=out/"host"/renamed.get(name,name)
   if changed:receipts.append(merge_module(body,classes,changed[0],dst))
   else:dst.write_bytes(body)
  for n in sorted(idx):
   rel=n[len(root):]
   if rel.startswith(("lib/host/","lib/cloudstream/","lib/echo/")):continue
   p=out/"jre"/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(z.read(n))
 for n,b in license_files.items():(out/"licenses"/n).write_bytes(b)
 (out/"licenses"/"SOURCE-PROVENANCE.txt").write_bytes(b"Private authored QA derivative only. Host GPLv3, BytecodeEditor MPL2.0 and OkHttp Apache2 source patches and original blob source retained in source-checkpoint.zip. Official source commits and compiler pins in runtime manifest. Complete corresponding source/third-party notice audit and full source build required before any public distribution. Original JRE legal and all retained JAR resource/license bytes preserved. Unused CloudStream/Echo plugin runtimes deliberately not staged.\n")
 (out/"licenses"/"source-checkpoint.zip").write_bytes(a.source.read_bytes())
 (out/"licenses"/"compiled-class-sha256.txt").write_bytes(cm)
 (out/"licenses"/"locked-dependency-sha256.txt").write_bytes(lm)
 (out/"licenses"/"merge-receipt.json").write_bytes((json.dumps({"schema":1,"qaOnly":True,"archiveFormat":"ZIP_STORED","modules":receipts},sort_keys=True,separators=(",",":"))+"\n").encode("utf-8"))
 need(len(receipts)==4 and (out/"jre/bin/java.exe").is_file() and (out/"jre/lib/modules").is_file(),"four modules and exact Windows JRE")
 # Stable classpath retains existing sorted original upstream names with replacements in their places.
 classpath=["host/"+renamed.get(n,n) for n in sorted(locked)]
 files=[{"path":p.relative_to(out).as_posix(),"bytes":p.stat().st_size,"sha256":sha_file(p)} for p in sorted(out.rglob("*"),key=lambda x:x.relative_to(out).as_posix()) if p.is_file()]
 need(len({r["path"].casefold() for r in files})==len(files),"stage duplicate path")
 receipt={"schema":1,"runtimeKind":"scancore-tsugi-v2","hostSourceCommit":"8557a66627c2c1045282888c83f15a9548f042c4","okhttpSourceCommit":"a94bdf152084d11acecd44dcd09ffef203f4f0aaf","hostPatchSha256":HOST_PATCH,"okhttpPatchSha256":OKHTTP_PATCH,"compilerSha256":COMPILER_SHA,"compilerVersion":"2.4.21","upstreamRuntimeArchiveSha256":RUNTIME_SHA,"lockedInputsSha256":LOCKED_SHA,"compiledClassManifestSha256":CLASS_MANIFEST_SHA,"mainClass":"com.mediumdev.scancore.host.desktop.MainKt","hostWire":"ndjson-rpc-v1","brokerWire":"tsugi-native-broker-v1","javaMajor":21,"target":"windows-x64","hostApiJar":"host/tsugi-scancore-api.jar","hostCoreJar":"host/tsugi-scancore-core.jar","hostDesktopJar":"host/tsugi-scancore-desktop.jar","okhttpJar":"host/tsugi-okhttp.jar","classpath":classpath,"files":files}
 manifest=out/"runtime-manifest.json";manifest.write_bytes((json.dumps(receipt,sort_keys=True,separators=(",",":"))+"\n").encode("utf-8"))
 need(all(sha_file(out/r["path"])==r["sha256"] and (out/r["path"]).stat().st_size==r["bytes"] for r in files),"stage recheck")
 print(json.dumps({"qaOnly":True,"manifestSha256":sha_file(manifest),"files":len(files),"classpath":len(classpath),"modules":receipts},separators=(",",":")))
if __name__=="__main__":main()

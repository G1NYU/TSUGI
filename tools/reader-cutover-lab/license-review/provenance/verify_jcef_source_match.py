#!/usr/bin/env python3
"""Verify vendor source archive, matching Git Java source tree and Thrift0.19 relocation.
No source or binary is executed. All inputs are exact public upstream bytes."""
import hashlib,pathlib,subprocess,sys,zipfile,collections
binary,source,repo,thrift=map(pathlib.Path,sys.argv[1:5])
def sha(p):
 with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
assert sha(binary)=="1899c0290d492ecb45ff2e12b9fbf63e52b262e989d55da8eb40812bf8a06030"
assert sha(source)=="d6bdb53acf704f3208eaf3c50cc6c8847b71631bc01642c3d14a03bd22005496"
assert sha(thrift)=="93334310686b6594800b431db134b5f37c3a02ad8dda71a9ea93d999389fc721"
commit="becc5ec31adc7ab1101f74a2920246842c462713"
raw=subprocess.check_output(["git","-C",str(repo),"ls-tree","-r",commit,"java"],text=True)
tree={}
for l in raw.splitlines():
 a,p=l.split("\t",1);tree[p.removeprefix("java/")]=a.split()[2]
with zipfile.ZipFile(source) as s,zipfile.ZipFile(binary) as b,zipfile.ZipFile(thrift) as t:
 rows={n:s.read(n) for n in s.namelist() if n.endswith(".java")}
 assert len(rows)==372 and all(hashlib.sha1(("blob "+str(len(v))+"\0").encode()+v).hexdigest()==tree[n] for n,v in rows.items())
 classes={n[:-6] for n in b.namelist() if n.endswith(".class")}
 outer={n.split("$")[0] for n in classes}
 assert len(classes)==3411 and len(outer)==375
 assert outer-{n[:-5] for n in rows}=={"module-info","com/jetbrains/cef/remote/thrift/transport/TTransportInputStream","com/jetbrains/cef/remote/thrift/transport/TTransportOutputStream"}
 assert tree["module-info.java"]=="c4dbd8477eafc3accd448281514caafbd99aa875"
 owner=rows["com/jetbrains/cef/remote/thrift/transport/TZlibTransport.java"]
 assert b"class TTransportInputStream" in owner and b"class TTransportOutputStream" in owner
 prefix="com/jetbrains/cef/remote/thrift/";changed=set();local=set();matches=0
 for n,v in rows.items():
  if not n.startswith(prefix):continue
  p="org/apache/thrift/"+n[len(prefix):]
  if p not in t.namelist():local.add(n[len(prefix):]);continue
  expected=t.read(p).decode().replace("org.apache.thrift","com.jetbrains.cef.remote.thrift").replace("org.slf4j","com.jetbrains.cef.remote.thrift").encode()
  if expected==v:matches+=1
  else:changed.add(n[len(prefix):])
 assert matches==125 and local=={"Logger.java","LoggerFactory.java"} and changed=={"ProcessFunction.java","TBaseAsyncProcessor.java","TNonblockingMultiFetchClient.java","partial/ThriftMetadata.java","partial/Validate.java","server/AbstractNonblockingServer.java","server/TThreadPoolServer.java","server/TThreadedSelectorServer.java"}
 print("JCEF_EXACT_JAVA_SOURCE",len(rows),"classes",len(classes),"Thrift mechanical",matches,"local edits",len(changed),"local classes",len(local))

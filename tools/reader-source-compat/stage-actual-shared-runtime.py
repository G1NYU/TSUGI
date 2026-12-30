
import hashlib,json,pathlib,sys,zipfile,stat
runtime_archive,source_archive,dest=map(pathlib.Path,sys.argv[1:4])
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
def unpack(archive,root,expected,size):
    need(archive.stat().st_size==size and sha(archive)==expected,"exact artifact bytes")
    root.mkdir()
    with zipfile.ZipFile(archive) as z:
        seen=set();total=0
        for row in z.infolist():
            rel=row.filename.rstrip("/")
            need(rel and "\\" not in rel and ":" not in rel and not rel.startswith("/") and all(c not in ("",".","..") for c in rel.split("/")) and rel.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),"exact safe artifact path")
            seen.add(rel.casefold());total+=row.file_size
            need(total<=512*1024*1024 and len(seen)<=2048,"bounded artifact extraction")
        z.extractall(root)
dest.mkdir()
runtime=dest/"java-assets";source=dest/"authored-lab"
unpack(runtime_archive,runtime,"aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a",156131373)
unpack(source_archive,source,"1864329147ea1852a36e19231d233cf03c35bbb4faca3fe8fbf7e198514d0e88",9803)
manifest=runtime/"manifest.json"
need(sha(manifest)=="fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345","exact runtime manifest")
m=json.loads(manifest.read_bytes())
need(len(m["files"])==346 and len(m["classpath"])==80,"exact final runtime inventory count")
need(sha(runtime/"host/agent.jar")=="0f3ea25fbbce270b1250fd6869ee599c754fc78905aadb7afda8a9fb041be58e" and sha(runtime/"host/verifier/VerifyPassiveJar.class")=="1ce2956926d5bf1e3703db06aa28ba26de265a8802b5fa198b41ad11d94ab3ff","exact agent/verifier")
need({p.name for p in source.iterdir()}=={"authored-fixture.jar","authored-fixture-receipt.json"},"exact separate fixture artifact")
jar=source/"authored-fixture.jar";expected="cdb803e573a0d80f59f8cdcc79a20752ef1203c60c90d8346c3347c39b869cab"
need(jar.stat().st_size==9658 and sha(jar)==expected,"exact signed authored fixture")
out=dest/"authored-source";out.mkdir();(out/(expected+".jar")).write_bytes(jar.read_bytes())

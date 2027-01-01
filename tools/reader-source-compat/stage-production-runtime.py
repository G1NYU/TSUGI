
"""Exact immutable native production candidate inputs. No source JAR in runtime."""
import hashlib,json,pathlib,sys,stat,zipfile,shutil
archive,dest,catalog=map(pathlib.Path,sys.argv[1:4])
family=len(sys.argv)==5 and sys.argv[4]=="--family-candidate"
if len(sys.argv)!=4 and not family:raise ValueError("Exact reviewed staging mode required")
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
need(archive.stat().st_size==156131373 and sha(archive)=="aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a","exact static runtime artifact")
dest.mkdir()
runtime=dest/"reader-runtime";runtime.mkdir()
with zipfile.ZipFile(archive) as z:
    seen=set();total=0
    for row in z.infolist():
        rel=row.filename.rstrip("/")
        need(rel and "\\" not in rel and ":" not in rel and not rel.startswith("/") and all(c not in ("",".","..") for c in rel.split("/")) and rel.casefold() not in seen and not stat.S_ISLNK(row.external_attr>>16),"exact safe runtime path")
        seen.add(rel.casefold());total+=row.file_size
        need(total<=512*1024*1024 and len(seen)<=2048,"bounded runtime extraction")
    z.extractall(runtime)
mf=runtime/"manifest.json"
need(sha(mf)=="fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345","exact runtime manifest")
m=json.loads(mf.read_bytes());expected={f["path"] for f in m["files"]}
need(len(expected)==len(m["files"])==346 and len(m["classpath"])==80 and "fixture.jar" not in expected and "host/runtime.jar" not in expected,"exact thin public runtime only")
need(expected=={p.relative_to(runtime).as_posix() for p in runtime.rglob("*") if p.is_file() and p!=mf},"exact runtime inventory")
for f in m["files"]:
    p=runtime/f["path"];need(p.stat().st_size==f["bytes"] and sha(p)==f["sha256"],"exact runtime bytes")
need(sha(runtime/"host/agent.jar")=="0f3ea25fbbce270b1250fd6869ee599c754fc78905aadb7afda8a9fb041be58e" and sha(runtime/"host/verifier/VerifyPassiveJar.class")=="1ce2956926d5bf1e3703db06aa28ba26de265a8802b5fa198b41ad11d94ab3ff","exact agent/verifier")
need(sha(catalog/"catalog.json")==("6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472" if family else "912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3"),"exact reviewed expanded source catalog")
c=json.loads((catalog/"catalog.json").read_bytes());need(c["schema"]==1 and len(c["entries"])==(115 if family else 14) and sum(len(e["source_ids"]) for e in c["entries"])==(116 if family else 15),"exact policy catalog count")
policies=dest/"reader-policies";policies.mkdir();(policies/"manifests").mkdir()
shutil.copyfile(catalog/"catalog.json",policies/"catalog.json")
for row in c["entries"]:
    path=row["manifest_path"];need(path=="manifests/"+row["manifest_sha256"]+".json","exact policy path")
    src=catalog/path;need(sha(src)==row["manifest_sha256"],"exact policy descriptor bytes")
    shutil.copyfile(src,policies/path)
print("EXACT_PUBLIC_RUNTIME_AND_NATIVE_POLICY_CATALOG_STAGED")

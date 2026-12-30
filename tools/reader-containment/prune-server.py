"""Deterministic removal of dormant server startup / GraphQL implementation.
Input is an independently verified, exact accepted authored fixture bundle;
this script never runs publisher code or attempts a production release.
No broad package trimming, no downloaded code modifications beyond this
explicit closed removal list. Preserve unmodified class bytes and license
files. The resulting runtime is a new forked artifact, not the upstream
runtime.jar or its original byte hash. Full app/publisher still requires
independent regression and corresponding-source review.
"""
import argparse, hashlib, json, pathlib, re, shutil, zipfile

def sha(path):
    with path.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(value,message):
    if not value:raise ValueError(message)
def removed_class(name):
    target=re.sub(r"^META-INF/versions/[0-9]+/","",name)
    if re.fullmatch(r"suwayomi/tachidesk/MainKt(?:\$[^/]+)?\.class",target):return True
    prefix="suwayomi/tachidesk/graphql/"
    if not target.startswith(prefix):return False
    tail=target[len(prefix):]
    # Source-reviewed API implementation only; config/data DTO classes and primitives
    # are used by ServerConfig/extensions and deliberately retained.
    return bool(re.fullmatch(r"GraphQL(?:Kt)?(?:\$[^/]+)?\.class",tail) or
        tail.startswith(("controller/","dataLoaders/","directives/","mutations/","queries/","subscriptions/")) or
        (tail.startswith("server/") and not tail.startswith("server/primitives/")))
def server_manifest(data):
    # Preserve all unrelated attributes/sections byte-for-byte, remove only
    # a real main class naming the removed server launcher.
    lines=data.splitlines(keepends=True)
    records=[]
    for line in lines:
        if line.startswith(b" ") and records and records[-1][-1].strip():records[-1].append(line)
        else:records.append([line])
    out=[]
    removed=[]
    for rec in records:
        raw=b"".join(rec)
        unfolded=b"".join(x.rstrip(b"\r\n")[1:] if i else x.rstrip(b"\r\n") for i,x in enumerate(rec))
        if unfolded.lower().startswith(b"main-class:") and unfolded.split(b":",1)[1].strip()==b"suwayomi.tachidesk.MainKt":
            removed.append(raw.decode("ascii"))
        else:out.append(raw)
    return b"".join(out),removed
def signature_metadata(name):
    return bool(re.fullmatch(r"META-INF/(?:[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]+)",name,re.I))
def inventory_jar(path):
    with zipfile.ZipFile(path) as z:
        names=z.namelist()
        need(len(names)==len(set(names)),"duplicate JAR paths")
        props={i.filename:(i.file_size,i.CRC) for i in z.infolist()}
    return props
def prune(src,dst):
    removed={};manifest_removed=[];old_count=0;kept=0;before=inventory_jar(src)
    need("suwayomi/tachidesk/MainKt.class" in before,"expected dormant server launcher absent")
    need(any(x.startswith("suwayomi/tachidesk/graphql/server/TachideskGraphQLServer") for x in before),"expected GraphQL endpoint implementation absent")
    with zipfile.ZipFile(src) as z,zipfile.ZipFile(dst,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as out:
        names=z.namelist()
        need(not any(signature_metadata(n) for n in names),"signed runtime cannot be altered with this transform")
        for i in z.infolist():
            old_count+=1
            if removed_class(i.filename):
                removed[i.filename]={"bytes":i.file_size,"sha256":hashlib.sha256(z.read(i)).hexdigest()}
                continue
            data=z.read(i)
            if i.filename=="META-INF/MANIFEST.MF":
                data,manifest_removed=server_manifest(data)
            # Fixed all build timestamps, exact stable source entry order.
            info=zipfile.ZipInfo(i.filename,date_time=(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
            info.external_attr=i.external_attr;info.create_system=i.create_system
            out.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
            kept+=1
    after=inventory_jar(dst)
    need(set(after)==set(before)-set(removed),"unexpected class/resource delta")
    need(not any(removed_class(x) for x in after),"legacy server startup/endpoint implementation retained")
    with zipfile.ZipFile(src) as a,zipfile.ZipFile(dst) as b:
        for name in after:
            original=a.read(name);actual=b.read(name)
            if name=="META-INF/MANIFEST.MF":original,_=server_manifest(original)
            need(actual==original,"unchanged resource bytes disagree "+name)
    return {"inputSha256":sha(src),"outputSha256":sha(dst),"inputBytes":src.stat().st_size,"outputBytes":dst.stat().st_size,
           "inputEntries":old_count,"retainedEntries":kept,"removedEntries":removed,"removedManifest":manifest_removed,
           "retainedStartupOther":[x for x in after if re.search(r"(?i)(server|javalin|graphql).*?(main|setup).*?\.class$",x)][:60], "retainedGraphQLCompatTypes":sum(x.startswith("suwayomi/tachidesk/graphql/") for x in after)}
def main():
    p=argparse.ArgumentParser()
    p.add_argument("--asset",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,required=True)
    p.add_argument("--manifest-sha256",required=True)
    args=p.parse_args()
    original=args.asset/"manifest.json"
    need(sha(original)==args.manifest_sha256,"wrong exact verified input manifest")
    manifest=json.loads(original.read_bytes())
    expected={f["path"]:f for f in manifest["files"]}
    actual={x.relative_to(args.asset).as_posix() for x in args.asset.rglob("*") if x.is_file()}
    need(actual=={"manifest.json"}|set(expected),"input manifest inventory")
    for rel,f in expected.items():
        path=args.asset/rel;need(path.stat().st_size==f["bytes"] and sha(path)==f["sha256"],"input byte mismatch "+rel)
    args.out.mkdir()
    for rel in expected:
        dst=args.out/rel;dst.parent.mkdir(parents=True,exist_ok=True)
        if rel!="host/runtime.jar":shutil.copyfile(args.asset/rel,dst)
    witness=prune(args.asset/"host/runtime.jar",args.out/"host/runtime.jar")
    newfiles=[]
    for rel in sorted(expected):
        path=args.out/rel;row={"path":rel,"bytes":path.stat().st_size,"sha256":sha(path)}
        if rel!="host/runtime.jar":need(row==expected[rel],"unrelated file modified "+rel)
        newfiles.append(row)
    result={**manifest,"files":newfiles,"legacyServerRemoval":{"sourceManifestSha256":args.manifest_sha256,"serverEndpointPrunedRuntimeSha256":witness["outputSha256"],"removedEntries":len(witness["removedEntries"])}}
    out_manifest=args.out/"manifest.json";out_manifest.write_text(json.dumps(result,separators=(",",":")),encoding="utf-8")
    (args.out.parent/"legacy-server-removal.json").write_text(json.dumps(witness,sort_keys=True,indent=2),encoding="utf-8")
    print("PRUNED_RUNTIME",json.dumps({k:v for k,v in witness.items() if k not in ("removedEntries","retainedStartupOther")}),"removed",len(witness["removedEntries"]),"manifest_sha256",sha(out_manifest))
    print("Retained potentially server-related class names (not claimed reachable):",witness["retainedStartupOther"])
if __name__=="__main__":main()

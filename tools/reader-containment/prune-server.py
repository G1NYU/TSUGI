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
    # Exact source-reviewed setup/UI families. ApplicationDirs and LooperThread
    # are declared in ServerSetup.kt but keep their separate class files.
    if re.fullmatch(r"suwayomi/tachidesk/server/(?:JavalinSetup|ServerSetupKt|util/(?:WebInterfaceManager(?:Kt)?|SystemTray(?:Kt)?|Browser(?:Kt)?))(?:\$[^/]+)?\.class",target):return True
    prefix="suwayomi/tachidesk/graphql/"
    if not target.startswith(prefix):return False
    tail=target[len(prefix):]
    # Source-reviewed API implementation only; config/data DTO classes and primitives
    # are used by ServerConfig/extensions and deliberately retained.
    return bool(re.fullmatch(r"GraphQL(?:\$[^/]+)?\.class",tail) or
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
def prune(src,dst):
    removed=[];manifest_removed=[];old_count=0;kept=0;duplicate_rows={}
    # Upstream accepted fat JAR already has repeated resource paths. Preserve
    # every retained occurrence, exact order and bytes, rather than silently
    # choose a first/last resource or alter classpath resolution.
    from collections import Counter
    import warnings
    with zipfile.ZipFile(src) as z,zipfile.ZipFile(dst,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as out:
        names=z.namelist()
        need("suwayomi/tachidesk/MainKt.class" in names,"expected dormant server launcher absent")
        need(any(x.startswith("suwayomi/tachidesk/graphql/server/TachideskGraphQLServer") for x in names),"expected GraphQL endpoint implementation absent")
        signatures=[n for n in names if signature_metadata(n)]
        need(not signatures,"signed runtime cannot be altered with this transform: "+str(signatures[:20]))
        counts=Counter(names)
        for ordinal,i in enumerate(z.infolist()):
            old_count+=1
            data=z.read(i) # exact occurrence, not lookup by ambiguous name
            if counts[i.filename]>1:duplicate_rows.setdefault(i.filename,[]).append(hashlib.sha256(data).hexdigest())
            if removed_class(i.filename):
                removed.append({"ordinal":ordinal,"name":i.filename,"bytes":i.file_size,"sha256":hashlib.sha256(data).hexdigest()})
                continue
            if i.filename=="META-INF/MANIFEST.MF":
                data,lines=server_manifest(data);manifest_removed+=lines
            # Fixed build timestamps, exact source entry order.
            info=zipfile.ZipInfo(i.filename,date_time=(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
            info.external_attr=i.external_attr;info.create_system=i.create_system
            with warnings.catch_warnings():
                warnings.filterwarnings("ignore",message="Duplicate name:",category=UserWarning)
                out.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=6)
            kept+=1
    with zipfile.ZipFile(src) as a,zipfile.ZipFile(dst) as b:
        expected=[i for i in a.infolist() if not removed_class(i.filename)]
        actual=b.infolist()
        need([i.filename for i in expected]==[i.filename for i in actual],"unexpected class/resource delta")
        need(not any(removed_class(i.filename) for i in actual),"legacy server startup/endpoint implementation retained")
        for prior,new in zip(expected,actual,strict=True):
            original=a.read(prior);data=b.read(new)
            if prior.filename=="META-INF/MANIFEST.MF":original,_=server_manifest(original)
            need(data==original,"unchanged resource bytes disagree "+prior.filename)
    # Duplicate differing classes were present in pinned upstream input.
    # Preserve exact occurrences for this authored fixture experiment, no
    # broad canonicalization; production review must decide those separately.
    differing=[name for name,rows in duplicate_rows.items() if name.endswith(".class") and len(set(rows))>1]
    print("SOURCE_DUPLICATE_PATHS",len(duplicate_rows),"different-byte duplicate classes",differing[:40])
    return {"inputSha256":sha(src),"outputSha256":sha(dst),"inputBytes":src.stat().st_size,"outputBytes":dst.stat().st_size,
           "inputEntries":old_count,"retainedEntries":kept,"removedEntries":removed,"removedManifest":manifest_removed,
           "duplicateInputOccurrences":duplicate_rows,"differingDuplicateClasses":differing,
           "retainedStartupOther":[i.filename for i in actual if re.search(r"(?i)(server|javalin|graphql).*?(main|setup).*?\.class$",i.filename)][:60],
           "retainedGraphQLCompatTypes":sum(i.filename.startswith("suwayomi/tachidesk/graphql/") for i in actual)}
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
    print("PRUNED_RUNTIME",json.dumps({k:v for k,v in witness.items() if k not in ("removedEntries","retainedStartupOther","duplicateInputOccurrences","differingDuplicateClasses")}),"removed",len(witness["removedEntries"]),"manifest_sha256",sha(out_manifest))
    print("Retained potentially server-related class names (not claimed reachable):",witness["retainedStartupOther"])
if __name__=="__main__":main()

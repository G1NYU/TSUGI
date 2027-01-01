#!/usr/bin/env python3
"""Stage exact native-only Reader runtime into a fresh *versioned* TSUGI payload.
No source, user data or legacy runtime can enter the new package. The caller
must compile the native app with the identical reviewed manifest digest.
This source-only helper never writes a release, tag, or installed profile."""
import argparse,hashlib,json,pathlib,re,shutil,zipfile
def need(ok,msg):
    if not ok:raise ValueError(msg)
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def safe(n):
    return len(n)<=240 and bool(re.fullmatch(r"[A-Za-z0-9._+/-]+",n)) and all(
        p not in ("",".","..") and not p.endswith(".") and not re.fullmatch(r"(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?",p) for p in n.split("/"))
def verify(root,pin):
    mf=root/"manifest.json"
    need(re.fullmatch(r"[0-9a-f]{64}",pin) and sha(mf)==pin,"native compiler/runtime manifest pin mismatch")
    m=json.loads(mf.read_bytes())
    need(set(m)=={"revision","files","classpath","launch","provenance"},"exact native manifest envelope")
    need(m["launch"]=={"mainClass":"mango.host.MainKt","agentJar":"host/agent.jar","verifierClass":"VerifyPassiveJar","verifierClasspath":"host/verifier"},"fixed native launch")
    need(0<len(m["files"])<=1024 and 0<len(m["classpath"])<=128,"bounded inventory")
    rows={};aliases=set();total=0
    for f in m["files"]:
        n=f["path"];p=root/n
        need(safe(n) and n.startswith(("host/","jre/","licenses/")) and "fixture.jar" not in n.lower() and n!="host/runtime.jar" and n not in rows and n.lower() not in aliases,"public runtime path only")
        need(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root),"exact regular staged file")
        need(p.stat().st_nlink==1 and p.stat().st_size==f["bytes"] and 0<=f["bytes"]<=256*1024*1024 and sha(p)==f["sha256"],"runtime exact size/hash/identity")
        total+=f["bytes"];need(total<=512*1024*1024,"runtime size bound")
        rows[n]=f;aliases.add(n.lower())
    need(set(rows)=={p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and p!=mf},"no extra files")
    cp=m["classpath"]
    need(len(cp)==len(set(cp)) and set(cp)=={n for n in rows if n.startswith("host/") and n.endswith(".jar")} and "host/agent.jar" in cp and "host/verifier/VerifyPassiveJar.class" in rows,"exact all runtime JARs/passive class separate")
    need("jre/bin/java.exe" in rows and "jre/lib/modules" in rows,"native Windows JRE")
    # Reject actual legacy server classes and cross-artifact duplicates.
    seen={}
    forbidden=re.compile(r"^(?:io/javalin/|org/eclipse/jetty/|jakarta/servlet/|org/h2/|org/postgresql/|com/zaxxer/hikari/|suwayomi/tachidesk/(?:MainKt|server/(?:ServerSetupKt|JavalinSetup|settings/generation/|util/(?:WebInterfaceManager|SystemTray))|graphql/(?:server/(?!primitives/)|controller/|queries/|mutations/|subscriptions/)))")
    for n in cp:
        with zipfile.ZipFile(root/n) as z:
            for name in z.namelist():
                name=re.sub(r"^META-INF/versions/[0-9]+/","",name)
                if name.endswith(".class") and name!="module-info.class":
                    need(not forbidden.match(name),"retired server implementation class")
                    need(name not in seen or seen[name]==n,"duplicate runtime class")
                    seen[name]=n
    return m,len(seen),total
def verify_policy(root,pin):
    catalog=root/"catalog.json"
    need(re.fullmatch(r"[a-f0-9]{64}",pin) and sha(catalog)==pin,"native compiler/policy catalog pin mismatch")
    d=json.loads(catalog.read_bytes())
    need(set(d)=={"schema","entries"} and d["schema"]==1 and 0<len(d["entries"])<=128,"exact bounded policy catalog")
    required={"catalog.json"};packages=set()
    for e in d["entries"]:
        h=e["manifest_sha256"];n=e["manifest_path"];p=root/n
        need(re.fullmatch(r"[a-f0-9]{64}",h) and n=="manifests/"+h+".json" and n not in required,"content-addressed reviewed policy")
        need(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root) and p.stat().st_nlink==1 and sha(p)==h,"exact policy file")
        m=json.loads(p.read_bytes())
        need(e["package"] not in packages and m["package"]==e["package"] and m["version_code"]==e["version_code"] and m["package_sha256"]==e["jar_sha256"] and {x["id"] for x in m["sources"]}==set(e["source_ids"]),"exact policy identity")
        required.add(n);packages.add(e["package"])
    # Exact private Scancore candidate's one independently pinned cover.
    # Older catalogue digests keep their original manifest-only inventory.
    if pin=="e2f88b2f73b29176fa6d94e145302f24df3891148043ebab18f037ea57532f9d":
        package="eu.kanade.tachiyomi.extension.all.peppercarrot"
        code=106002
        source="279282683217001983"
        jar="2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4"
        descriptor="c1197321894399e4d4841276079438411db17ce627dd023cd9560f7db2f7afd6"
        cover="ad925a7d72020473b65911046f2b4edd2028c596fb8999793b778d99f4309f4b"
        names=[e for e in d["entries"] if e["package"]==package]
        need(len(d["entries"])==116 and sum(len(e["source_ids"]) for e in d["entries"])==117 and len(names)==1,"exact private source inventory")
        entry=names[0]
        need(entry["version_code"]==code and entry["jar_sha256"]==jar and entry["source_ids"]==[source] and
             entry["manifest_sha256"]==descriptor and entry["manifest_path"]=="manifests/"+descriptor+".json","exact parent cover descriptor")
        rel="covers/"+cover+".json"
        p=root/rel
        def reparse(path):
            return path.is_symlink() or bool(getattr(path.lstat(),"st_file_attributes",0)&0x400)
        need(p.parent.is_dir() and not reparse(p.parent) and p.is_file() and not reparse(p) and
             p.resolve().is_relative_to(root) and p.stat().st_nlink==1 and sha(p)==cover,"exact plain private cover descriptor")
        expected={"catalog_digest":descriptor,"package":package,"package_sha256":jar,"role":"cover",
                  "routes":[{"origin":"https://www.peppercarrot.com","path":"/0_sources/0ther/artworks/low-res/2016-02-24_vertical-cover_remake_by-David-Revoy.jpg"}],
                  "schema":1,"source":source,"version_code":code}
        need(json.loads(p.read_bytes())==expected,"exact cover authority binding")
        need({x.name for x in p.parent.iterdir()}=={p.name},"exact cover directory")
        required.add(rel)
    need(required=={p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()},"no source artifact or extra policy")
    return d
def verify_stubs(stubs,class_pin,script_pin):
    need({p.name for p in stubs.iterdir()}=={"TsugiReadLauncher.class","fetch-read-tools.ps1"},"only version transition tombstones")
    for p in stubs.iterdir():need(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<16384,"ordinary bounded tombstones")
    need(re.fullmatch(r"[a-f0-9]{64}",class_pin) and re.fullmatch(r"[a-f0-9]{64}",script_pin) and sha(stubs/"TsugiReadLauncher.class")==class_pin and sha(stubs/"fetch-read-tools.ps1")==script_pin,"exact compiled inert tombstone pins")
def stage(root,current,stubs,policy,pin,policy_pin,class_pin,script_pin,runtime_name="reader-mango"):
    need(current.is_dir() and not current.is_symlink(),"existing fresh native package payload")
    for n in ("reader-mango","reader-runtime","read-launcher","read-tools","reader-redo","reader-redo-source","reader-policies","reader-licenses","data","webview2"):
        need(not (current/n).exists(),"fresh payload only, no retired runtime or user data: "+n)
    m,count,total=verify(root,pin)
    policy_data=verify_policy(policy,policy_pin)
    verify_stubs(stubs,class_pin,script_pin)
    # The build caller compiles the pinned inert tombstone Java source and
    # copies the pinned fail-closed script, then runs their refusal probes.
    # This helper holds no installed user path and never migrates/deletes.
    shutil.copytree(root,current/runtime_name)
    shutil.copytree(stubs,current/"read-launcher")
    shutil.copytree(policy,current/"reader-policies")
    need(verify_policy(current/"reader-policies",policy_pin)==policy_data,"exact policy sibling stage")
    final,classes,bytes=verify(current/runtime_name,pin)
    need(final==m and classes==count and bytes==total,"exact new runtime stage")
    print("TSUGI_NATIVE_READER_TRANSITION_PAYLOAD",pin,len(m["files"]),len(m["classpath"]),count,total,"policy",policy_pin,len(policy_data["entries"]),flush=True)
def verify_license(root,pin,runtime,runtime_pin):
    mf=root/"manifest.json"
    need(re.fullmatch(r"[a-f0-9]{64}",pin) and sha(mf)==pin,"exact package license manifest")
    m=json.loads(mf.read_bytes())
    need(set(m)=={"schema","runtime_manifest_sha256","review_source_commit","role","supersedes","files","research_only"} and m["schema"]==1 and m["runtime_manifest_sha256"]==runtime_pin and m["review_source_commit"]=="a41ba23c62c2a919d87af98b60eef99102fc1736" and m["role"]=="authoritative-license-evidence-only" and m["research_only"] is True,"exact research-only license sibling authority")
    replace=m["supersedes"]
    need(replace=={"runtime_path":"licenses/sbom.json","runtime_sha256":sha(runtime/"licenses/sbom.json"),"replacement_path":"sbom.json","replacement_sha256":sha(root/"sbom.json")},"license evidence supersedes only runtime SBOM")
    seen=set();alias=set();total=0
    for f in m["files"]:
        n=f["path"];p=root/n
        need(safe(n) and n not in seen and n.lower() not in alias and not n.lower().endswith((".jar",".class",".dll",".exe")) and p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root),"no executable or alias/extra license payload")
        need(p.stat().st_nlink==1 and p.stat().st_size==f["bytes"] and sha(p)==f["sha256"],"exact license evidence file")
        total+=f["bytes"];need(total<=16*1024*1024,"bounded license evidence")
        seen.add(n);alias.add(n.lower())
    need(seen=={p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and p!=mf} and {"NOTICE.txt","sbom.json","review/evidence.json","review/SOURCE-PROVENANCE.md","review/provenance/evidence.json"}<=seen,"exact complete evidence sibling")
    sbom=json.loads((root/"sbom.json").read_bytes())
    need(not any(l.get("license",{}).get("name")=="NOASSERTION" for c in sbom["components"] for l in c.get("licenses",[])),"corrected SBOM")
    return m,len(seen),total
def stage_final(root,current,stubs,policy,license_root,pin,policy_pin,license_pin,class_pin,script_pin):
    # All source-owned evidence admission before copying any stage bytes.
    l,count,total=verify_license(license_root,license_pin,root,pin)
    stage(root,current,stubs,policy,pin,policy_pin,class_pin,script_pin,runtime_name="reader-runtime")
    shutil.copytree(license_root,current/"reader-licenses")
    after,n,b=verify_license(current/"reader-licenses",license_pin,current/"reader-runtime",pin)
    need(after==l and n==count and b==total,"exact final package-owned notices")
    print("TSUGI_AUTHORITATIVE_LICENSE_SIBLING",license_pin,count,total,flush=True)
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--runtime",type=pathlib.Path,required=True)
    p.add_argument("--current",type=pathlib.Path,required=True)
    p.add_argument("--stubs",type=pathlib.Path,required=True)
    p.add_argument("--policy-root",type=pathlib.Path,required=True)
    p.add_argument("--native-policy-sha256",required=True)
    p.add_argument("--license-root",type=pathlib.Path,required=True)
    p.add_argument("--license-manifest-sha256",required=True)
    p.add_argument("--native-manifest-sha256",required=True)
    p.add_argument("--research-only",action="store_true",required=True)
    p.add_argument("--stub-class-sha256",required=True)
    p.add_argument("--stub-script-sha256",required=True)
    p.add_argument("--verify-only",action="store_true")
    a=p.parse_args()
    roots=[x.resolve() for x in (a.runtime,a.current,a.stubs,a.policy_root,a.license_root)]
    if a.verify_only:
        verify_stubs(roots[2],a.stub_class_sha256,a.stub_script_sha256)
        print("VERIFIED_NATIVE_RUNTIME",verify(roots[0],a.native_manifest_sha256)[1:],"policy entries",len(verify_policy(roots[3],a.native_policy_sha256)["entries"]),"license",verify_license(roots[4],a.license_manifest_sha256,roots[0],a.native_manifest_sha256)[1:])
    else:stage_final(*roots,a.native_manifest_sha256,a.native_policy_sha256,a.license_manifest_sha256,a.stub_class_sha256,a.stub_script_sha256)

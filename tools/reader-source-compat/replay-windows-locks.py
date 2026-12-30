#!/usr/bin/env python3
"""Replay reviewable locked dependency/source inputs from exact green Linux lab."""
import hashlib,json,pathlib,re,sys,zipfile
project,archive,prior=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4])
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
need(archive.stat().st_size==77888 and sha(archive)=="09cb90c75b737543642cde50b6069d9d4c3505cb4587bcd2a0ce9040c97cc1d3","exact Linux witness bytes")
prefix="reader-source-compat/"
prior.mkdir()
locks=["AndroidCompat/Config/gradle.lockfile","AndroidCompat/gradle.lockfile","compat/gradle.lockfile","server/server-config/gradle.lockfile","config-resource-generator/gradle.lockfile","gradle/verification-metadata.xml"]
with zipfile.ZipFile(archive) as z:
    names=z.namelist()
    need(len(names)==len(set(names)),"ambiguous witness paths")
    old=json.loads(z.read(prefix+"source-inventory.json"))
    current=json.loads((project/"source-inventory.json").read_bytes())
    # No CRLF, checkout drift or unexpected source changes. The Windows staging
    # script only normalizes LF so all selected source file bytes match.
    if current!=old:
        a={f["path"]:f for f in old["files"]};b={f["path"]:f for f in current["files"]}
        raise ValueError(("exact selected source differs",[(k,a.get(k),b.get(k)) for k in sorted(set(a)|set(b)) if a.get(k)!=b.get(k)][:20]))
    for name in locks:
        raw=z.read(prefix+name)
        p=project/name
        need(not p.exists(),"pre-existing lock/verification metadata")
        p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)
    for name in ["dependency-audit.json","thin-authored-bundle/manifest.json","config-resource-generator/build/generated/main/server-reference.conf"]:
        x=prior/pathlib.Path(name).name
        x.write_bytes(z.read(prefix+name))
need(sha(prior/"manifest.json")=="086e71742602f24aa42e2dd504eb37753dbed034697a393030f214eec62351e2","exact prior thin manifest")
need(sha(prior/"server-reference.conf")=="2956af621b756302a9bc52d9e1c35c4d1ec31c1d2183facf696cf85dd91046ab","exact prior generated defaults")
build=project/"build.gradle.kts";text=build.read_text()
needle="dependencyLocking { lockAllConfigurations() }"
need(text.count(needle)==1,"lock replay policy")
build.write_bytes(text.replace(needle,"dependencyLocking { lockAllConfigurations(); lockMode.set(org.gradle.api.artifacts.dsl.LockMode.STRICT) }").encode())
receipt={"sourceInventorySha256":sha(project/"source-inventory.json"),"lockedBuildPolicySha256":sha(build),"locks":[{"path":n,"sha256":sha(project/n)} for n in locks]}
(prior/"locked-inputs.json").write_text(json.dumps(receipt,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
print("EXACT_SOURCE_AND_LOCK_REPLAY",len(old["files"]),"source files",len(locks),"locks/verification",flush=True)

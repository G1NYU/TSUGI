"""Generate exact UI descriptor pins from already-authenticated compiled inventory evidence.
This intentionally does not download, run Java, open providers or inspect user files."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import sys
import zipfile

root, pins_path, inventory_path, out = map(Path, sys.argv[1:])
pins = json.loads(pins_path.read_text(encoding="utf-8-sig"))
def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()
def require(ok, message):
    if not ok:
        raise ValueError(message)
def exact_hex(value, size):
    return bool(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{%s}" % size, value))
require(pins["releaseVersion"] == "1.1.14" and pins["repository"] == "G1NYU/TSUGI", "Wrong exact candidate")
for key in ("setup_sha256","zip_sha256","exe_sha256","launcher_sha256","java_sha256","runtime_manifest_sha256","redo_manifest_sha256","inventory_evidence_sha256","inventory_proof_sha256","inventory_map_sha256","package_sha256"):
    require(exact_hex(pins[key],64),f"Unfilled {key}")
require(exact_hex(pins["commit"],40) and exact_hex(pins["revision"],40), "Missing commit/revision pin")
require(pins["launcher_sha256"]==pins["exe_sha256"],"Stable launcher must be installed exact native executable copy")
require(sha(root/"Tsugi-windows-x64-setup.exe")==pins["setup_sha256"],"Setup mismatch")
require(sha(root/"Tsugi-windows-x64.zip")==pins["zip_sha256"],"Portable ZIP mismatch")
require(sha(root/"package.zip")==pins["package_sha256"] and (root/"package.zip").stat().st_size==pins["package_size"],"Outer package mismatch")
require(exact_hex(pins["native"]["receipt_sha256"],64),"Missing independently validated native receipt pin")
with zipfile.ZipFile(root/"package.zip") as outer:
    require(outer.namelist().count("NATIVE-READER-BUILD-RECEIPT.json")==1,"Nonunique native receipt")
    require(hashlib.sha256(outer.read("NATIVE-READER-BUILD-RECEIPT.json")).hexdigest()==pins["native"]["receipt_sha256"],"Exact native receipt differs")
require(sha(inventory_path)==pins["inventory_artifact"]["digest"] and inventory_path.stat().st_size==pins["inventory_artifact"]["size"],"Compiled inventory archive mismatch")
with zipfile.ZipFile(inventory_path) as evidence:
    require(sorted(evidence.namelist())==["redo-current-inventory-proof.json","redo-inventory-delta.json"],"Unexpected inventory evidence paths")
    data=evidence.read("redo-inventory-delta.json")
    proof_bytes=evidence.read("redo-current-inventory-proof.json")
    require(hashlib.sha256(data).hexdigest()==pins["inventory_evidence_sha256"] and hashlib.sha256(proof_bytes).hexdigest()==pins["inventory_proof_sha256"],"Exact compiled inventory evidence mismatch")
    proof=json.loads(proof_bytes)
    require(proof["revision"]==pins["revision"] and proof["descriptor_map_sha256"]==pins["inventory_map_sha256"] and proof["exact_equal"] is True and proof["verifiedLiveReading"] is False and proof["summary"]=={"total":1405,"eligible":1006,"englishEligible":280,"broken":390},"Wrong same-package compiled inventory proof")
    inv=json.loads(data)
with zipfile.ZipFile(root/"Tsugi-windows-x64.zip") as z:
    names=[i.filename for i in z.infolist()]
    require(len(names)==len(set(n.casefold() for n in names)), "Duplicate ZIP entries")
    for n in names:
        require(not PurePosixPath(n).is_absolute() and "\\" not in n and ":" not in n and all(x not in (".","..") for x in n.split("/")), "Unexpected ZIP entry")
    build=json.loads(z.read("BUILD-INFO.json"))
    for key in ("repository","commit","releaseVersion"):
        require(build[key]==pins[key],f"BUILD-INFO {key} mismatch")
    require(str(build["run_id"])==str(pins["run"]) and str(build["run_attempt"])==str(pins["run_attempt"]), "Wrong immutable candidate workflow run")
    manifest_path="current/reader-redo-source/PACKAGE-MANIFEST.json"
    for filename,key in (("current/Tsugi.exe","exe_sha256"),("current/reader-runtime/jre/bin/java.exe","java_sha256"),("current/reader-runtime/manifest.json","runtime_manifest_sha256"),(manifest_path,"redo_manifest_sha256")):
        with z.open(filename) as f:
            require(hashlib.file_digest(f,"sha256").hexdigest()==pins[key], f"{filename} digest mismatch")
    require(json.loads(z.read(manifest_path))["revision"]==pins["revision"],"Wrong bundled Redo revision")
require(inv["newRevision"]==pins["revision"] and inv["verifiedLiveReading"] is False,"Expected pinned compiled inventory comparison, not live reading")
rows=[]
for id in ("WEEBCENTRAL","MANGAGEKO"):
    r=inv["targetRows"][id]["new"]
    require(r["identity"]=={"kind":"source","engine":"kotatsu-redo","id":id},"Wrong compiled source identity")
    require(r["lang"]=="en" and r["upstreamBroken"] is False and r["contentType"] not in ("BOOK","NOVEL") and r["domains"],"Source no longer desktop-eligible")
    domains=r["domains"]
    require(len(set(domains))==len(domains) and all(re.fullmatch(r"[a-z0-9.-]+",d) and "." in d for d in domains),"Unexpected compiled source domain")
    rows.append({"id":id,"name":r["name"],"lang":r["lang"],"contentType":r["contentType"],"upstreamBroken":r["upstreamBroken"],"desktopReadable":True,"domains":domains})
result={"revision":pins["revision"],"redo_manifest_sha256":pins["redo_manifest_sha256"],"inventory_evidence_sha256":pins["inventory_evidence_sha256"],"sources":rows}
with out.open("x",encoding="utf-8",newline="\n") as f:
    json.dump(result,f,ensure_ascii=False,indent=2)
print("PASS authenticated exact package/compiled-descriptor binding inputs")
print("descriptor_sha256="+sha(out))

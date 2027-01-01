# QA-only: archive already independently pinned + authenticated by metadata.
import hashlib,json,pathlib,re,stat,sys,zipfile,shutil
root=pathlib.Path(sys.argv[1])
pins=json.loads(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))["candidate"]
def check_fields(obj, expected):
    for key,value in expected.items():
        assert key in obj and str(obj[key])==str(value), f"Candidate receipt mismatch: {key}"
def sha_file(file):
    with open(file,"rb") as src:return hashlib.file_digest(src,"sha256").hexdigest()
def safe_archive(z):
    seen=set()
    for row in z.infolist():
        name=row.filename.rstrip('/')
        p=pathlib.PurePosixPath(name)
        assert name and not p.is_absolute() and '\\' not in name and ':' not in name and all(x not in ('','.','..') for x in name.split('/'))
        assert name.casefold() not in seen;seen.add(name.casefold())
        assert not stat.S_ISLNK(row.external_attr>>16)
    assert z.testzip() is None
def jread(z,name):return json.loads(z.read(name).decode('utf-8-sig'))
oldzip="8898f4b8e907861ef7f40b51345e67db2927bcd9cd0772b68f6d3ca60b2662a0"
redo=pins["redo"]["manifest_sha256"]
runtime="fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345"
policy="6a2476af4a0446895fa8ed87d9c7f2ddba7eedbb9f7d6e9a6ee8234b70e62472"
assert pins["policy_catalog_sha256"]==policy
expected={"repository":"G1NYU/TSUGI","commit":pins["commit"],"ref":pins["ref"],"releaseVersion":"1.1.14","source_parent":pins["source_parent"]}
assert (root/'package.zip').stat().st_size==pins['size'] and sha_file(root/'package.zip')==pins['sha256'], 'Immutable outer package mismatch'
with zipfile.ZipFile(root/'package.zip') as z:
    safe_archive(z)
    assert set(r.filename for r in z.infolist())=={"Tsugi-windows-x64.zip","Tsugi-windows-x64-setup.exe","SHA256SUMS.txt","NATIVE-READER-PACKAGE-RECEIPT.json","PACKAGE-INPUTS-INFO.json","NATIVE-READER-BUILD-RECEIPT.json","MACHINE-HELPER-INFO.json","MACHINE-IMPORTS.txt","INSTALLER-INFO.json"}
    checks={}
    for line in z.read('SHA256SUMS.txt').decode('utf-8-sig').splitlines():
        m=re.fullmatch(r'([a-fA-F0-9]{64})\s+\*?(Tsugi-windows-x64(?:-setup\.exe|\.zip))',line.strip())
        assert m and m[2] not in checks
        checks[m[2]]=m[1].lower()
    assert set(checks)=={"Tsugi-windows-x64-setup.exe","Tsugi-windows-x64.zip"}
    # The independent exact GitHub archive hash pins every nested byte. If the
    # runner's inner asset log is not yet available, derive both inner hashes
    # only from these already-authenticated bytes and independently compare the
    # compiler receipt, SHA256SUMS, actual extracted files and portable content.
    derived=pins["setup_sha256"] is None and pins["zip_sha256"] is None
    if derived:
        assert pins["inner_hashes_from_pinned_outer"] is True
        pins["setup_sha256"]=checks["Tsugi-windows-x64-setup.exe"]
        pins["zip_sha256"]=checks["Tsugi-windows-x64.zip"]
    assert checks=={"Tsugi-windows-x64-setup.exe":pins["setup_sha256"],"Tsugi-windows-x64.zip":pins["zip_sha256"]}
    inputs=jread(z,"PACKAGE-INPUTS-INFO.json")
    check_fields(inputs,{**expected,"run":pins["run"],"renderer_source":pins["commit"],"predecessor_zip_sha256":oldzip,"redo_artifact":pins["redo"]["id"],"redo_producer_commit":pins["redo"]["commit"],"redo_producer_run":pins["redo"]["run"],"redo_artifact_digest":pins["redo"]["digest"],"redo_manifest_sha256":redo,"policy_catalog_sha256":policy})
    assert inputs["research_only"] is True and inputs["fresh_native_and_renderer"] is True
    assert "recovery_manifest_sha256" not in inputs
    for alias,key in [("native","native"),("helper","helper"),("renderer","renderer"),("browser","browser_evidence")]:
        check_fields(inputs,{key+"_artifact":pins[alias]["id"]})
        # upload-artifact emits bare 64-hex; the REST metadata uses sha256:.
        # Accept only those two exact spellings of the independently pinned hash.
        digest=pins[alias]["digest"]
        assert re.fullmatch(r"sha256:[0-9a-f]{64}",digest)
        assert inputs[key+"_digest"] in (digest,digest.removeprefix("sha256:")), f"Candidate receipt mismatch: {key}_digest"
    assert hashlib.sha256(z.read("NATIVE-READER-BUILD-RECEIPT.json")).hexdigest()==pins["native"]["receipt_sha256"]
    app=jread(z,"NATIVE-READER-BUILD-RECEIPT.json")
    check_fields(app,{**expected,"run_id":pins["run"],"run_attempt":pins["run_attempt"],"exe_sha256":pins["exe_sha256"],"architecture":"windows-x64","redo_artifact":pins["redo"]["id"],"redo_manifest_sha256":redo,"runtime_artifact":18260861785,"runtime_manifest_sha256":runtime,"policy_catalog_sha256":policy,"renderer_artifact":pins["renderer"]["id"],"renderer_artifact_sha256":pins["renderer"]["digest"].removeprefix("sha256:"),"renderer_source_commit":pins["commit"]})
    assert app["renderer_pending"] is False
    assert hashlib.sha256(z.read("MACHINE-HELPER-INFO.json")).hexdigest()==pins["helper"]["receipt_sha256"]
    helper=jread(z,"MACHINE-HELPER-INFO.json")
    check_fields(helper,{k:v for k,v in expected.items() if k!="source_parent"})
    check_fields(helper,{"run_id":pins["run"],"run_attempt":app["run_attempt"],"architecture":"windows-x64"})
    assert helper["machine_fixture_only"] is False and helper["machine_updater_sha256"] == pins["helper"]["exe_sha256"]
    installer=jread(z,"INSTALLER-INFO.json")
    check_fields(installer,{"repository":"G1NYU/TSUGI","commit":pins["commit"],"run_id":pins["run"],"run_attempt":app["run_attempt"],"architecture":"windows-x64","tag":"v1.1.14","portable_payload_sha256":pins["zip_sha256"],"installer_sha256":pins["setup_sha256"],"machine_updater_sha256":pins["helper"]["exe_sha256"]})
    assert installer["machine_launcher_protocol"] == 1 and type(installer["machine_launcher_protocol"]) is int
    assert "native_recovery_manifest_sha256" not in installer and "machine_fixture_only" not in installer
    receipt=jread(z,"NATIVE-READER-PACKAGE-RECEIPT.json")
    check_fields(receipt,{"source_commit":pins["commit"],"run":pins["run"],"runtime_manifest_sha256":runtime,"policy_manifest_sha256":policy,"runtime_artifact_id":18260861785,"runtime_artifact_sha256":"aedba0aea085f05ebf6f4e052a02ff45d87c7157517a1da6d171ba462c32a64a","license_manifest_sha256":"f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8"})
    assert receipt["research_only"] is True
    for name,digest in checks.items():
        dest=root/name
        with z.open(name) as src, open(dest,'xb') as out:shutil.copyfileobj(src,out)
        assert sha_file(dest)==digest
with zipfile.ZipFile(root/'Tsugi-windows-x64.zip') as z:
    safe_archive(z)
    build=jread(z,"BUILD-INFO.json")
    check_fields(build,{"repository":"G1NYU/TSUGI","commit":pins["commit"],"releaseVersion":"1.1.14","distribution":"tsugi","edition":"kai","architecture":"windows-x64"})
    check_fields(build,{"run_id":pins["run"],"run_attempt":app["run_attempt"],"ref":pins["ref"]})
    for key in ("launcher_protocol","package_format","machine_launcher_protocol"):
        assert type(build[key]) is int and build[key] == 1
    assert "machine_fixture_only" not in build and "native_recovery_manifest_sha256" not in build
    for name,digest in [("current/Tsugi.exe",pins["exe_sha256"]),("current/reader-runtime/jre/bin/java.exe",pins["native"]["java_sha256"]),("current/reader-redo-source/PACKAGE-MANIFEST.json",redo),("current/reader-runtime/manifest.json",runtime),("current/reader-policies/catalog.json",policy)]:
        with z.open(name) as src:assert hashlib.file_digest(src,'sha256').hexdigest()==digest
    catalogue=jread(z,"current/reader-policies/catalog.json")
    assert catalogue["schema"]==1 and len(catalogue["entries"])==115 and sum(len(e["source_ids"])for e in catalogue["entries"])==116
    expected_policy_paths={"current/reader-policies/catalog.json"}
    for e in catalogue["entries"]:
        h=e["manifest_sha256"];assert re.fullmatch(r"[a-f0-9]{64}",h) and e["manifest_path"]=="manifests/"+h+".json"
        name="current/reader-policies/"+e["manifest_path"]
        assert name not in expected_policy_paths;expected_policy_paths.add(name)
        with z.open(name) as src:assert hashlib.file_digest(src,"sha256").hexdigest()==h
    assert {r.filename for r in z.infolist() if not r.is_dir() and r.filename.startswith("current/reader-policies/")}==expected_policy_paths
with open(root/'verified-package-pins.json','x',encoding='utf-8') as out:
    json.dump({'candidate':pins,'inner_hashes_derived_from_exact_outer':derived},out,indent=2)
print('PASS exact 1.1.14 same-run candidate receipts, archive CRC, authenticated archive assets, and independent native/helper executable pins')
print('Verified Setup SHA256:',pins['setup_sha256'])
print('Verified portable ZIP SHA256:',pins['zip_sha256'])

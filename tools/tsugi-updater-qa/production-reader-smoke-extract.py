import hashlib,json, pathlib, stat, sys, zipfile
root=pathlib.Path(sys.argv[1])
def extract(archive,dest):
    with zipfile.ZipFile(archive) as z:
        assert z.testzip() is None
        seen=set()
        for row in z.infolist():
            name=row.filename.rstrip('/')
            path=pathlib.PurePosixPath(name)
            assert name and not path.is_absolute() and '\\' not in name and ':' not in name and all(x not in ('','.','..') for x in name.split('/'))
            assert name.casefold() not in seen;seen.add(name.casefold())
            assert not stat.S_ISLNK(row.external_attr>>16)
        z.extractall(dest)
app=root/'app'
extract(root/'app.zip',app)
assert not (app/'web').exists() and not (app/'read-tools').exists()
receipt=json.loads((app/'NATIVE-READER-BUILD-RECEIPT.json').read_text(encoding='utf-8-sig'))
assert receipt['commit']=='51fa7779b2ce2bedce08a0a0e3e88cfe145188aa'
assert receipt['source_parent']=='551c282b2b6e2f11137da4057f11d4fa66f9ba0d'
assert receipt['renderer_pending'] is True
assert receipt['runtime_artifact']==18260861785
assert receipt['releaseVersion']=='1.1.12'
assert receipt['purpose']=='private genuine 1.1.12 canonical release-profile native Reader; exact final renderer independently overlaid; no source fixture, no release'
assert receipt['renderer_source_commit']=='b0750271c52ad75ac6ad6c703830340313f16782'
assert receipt['renderer_artifact']==18266271178
assert receipt['renderer_artifact_sha256']=='9045dcab655a0eaaceadfc1d12fbc6754d9d8f1dd1fe9f24af733a31e32bef87'
assert receipt['redo_artifact']==18266412740
assert receipt['redo_manifest_sha256']=='5e2d7f8eb3c59399cfc0e836bc6614c62065d7465a0451058af2fe214b72f15f'
assert receipt['runtime_manifest_sha256']=='fe65024d37555607e21678d7b90b156bb90a6e84d28b1f39f4f58eaa57899345'
assert receipt['policy_catalog_sha256']=='912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3'
assert receipt['repository']=='G1NYU/TSUGI' and str(receipt['run_id'])=='52816830716'
assert receipt['ref']=='refs/heads/research/tsugi-1.1.12-test'
assert receipt['architecture']=='windows-x64'
assert receipt['exe_sha256']=='68b01477412bd0caf062d519d11c369f9a8d4ce747339bd6830bd5a6a44e93d2'
assert (app/'reader-runtime').is_dir() and (app/'reader-policies').is_dir() and (app/'reader-redo').is_dir() and (app/'reader-redo-source').is_dir()
assert not (app/'reader-runtime'/'fixture.jar').exists() and not (app/'reader-runtime'/'host'/'runtime.jar').exists()
print('Verified exact canonical EXE SHA256: '+receipt['exe_sha256'])
assert hashlib.file_digest(open(app/'Tsugi.exe','rb'),'sha256').hexdigest()==receipt['exe_sha256']
extract(root/'renderer.zip',app/'web')
assert (app/'web'/'index.html').is_file()
print('PASS immutable exact native app, renderer archive CRC, receipt and executable identity')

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
assert receipt['commit']=='145093fcd7245f28b3eaf44aa6ae63a5ac8794cd'
assert receipt['source_parent']=='2b1abc71f97ba74c3f0b45de14353204e461ebb3'
assert receipt['renderer_pending'] is True
assert receipt['runtime_artifact']==18260861785
assert receipt['exe_sha256']=='f3455c3ab9eab760590ec3b6bd437d0fe9fdc44840f48c826b00a0640c6ca623'
assert hashlib.file_digest(open(app/'Tsugi.exe','rb'),'sha256').hexdigest()==receipt['exe_sha256']
extract(root/'renderer.zip',app/'web')
assert (app/'web'/'index.html').is_file()
print('PASS immutable exact native app, renderer archive CRC, receipt and executable identity')

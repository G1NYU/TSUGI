import hashlib,json,pathlib,re,stat,sys,zipfile,shutil
root=pathlib.Path(sys.argv[1])
package=root/'package.zip'
with zipfile.ZipFile(package) as z:
    assert z.testzip() is None
    seen=set()
    for row in z.infolist():
        name=row.filename.rstrip('/')
        p=pathlib.PurePosixPath(name)
        assert name and not p.is_absolute() and '\\' not in name and ':' not in name and all(x not in ('','.','..') for x in name.split('/'))
        assert name.casefold() not in seen;seen.add(name.casefold())
        assert not stat.S_ISLNK(row.external_attr>>16)
    checks={}
    for line in z.read('SHA256SUMS.txt').decode('utf-8-sig').splitlines():
        m=re.fullmatch(r'([a-fA-F0-9]{64})\s+\*?(Tsugi-windows-x64(?:-setup\.exe|\.zip))',line.strip())
        assert m and m[2] not in checks
        checks[m[2]]=m[1].lower()
    assert len(checks)==2
    assert checks['Tsugi-windows-x64-setup.exe']=='bcba39e045e7056e26bb62da8179196ee451e98496f8fd4ac339f056ae8e5e2e'
    for name,digest in checks.items():
        dest=root/name
        with z.open(name) as src,open(dest,'wb') as out:shutil.copyfileobj(src,out)
        with open(dest,'rb') as src:assert hashlib.file_digest(src,'sha256').hexdigest()==digest
    inputs=json.loads(z.read('PACKAGE-INPUTS-INFO.json').decode('utf-8-sig'))
    assert inputs['repository']=='G1NYU/TSUGI'
    assert inputs['commit']=='5fb4758c4229792da80754ab63f764571a0b7f90'
    assert str(inputs['run'])=='52836706360'
    assert inputs['ref']=='refs/heads/research/tsugi-1.1.12-test'
    assert inputs['research_only'] is True
with zipfile.ZipFile(root/'Tsugi-windows-x64.zip') as z:
    assert z.testzip() is None
    with z.open('current/Tsugi.exe') as src: assert hashlib.file_digest(src,'sha256').hexdigest()=='68b01477412bd0caf062d519d11c369f9a8d4ce747339bd6830bd5a6a44e93d2'
print('PASS exact private package receipt, CRC, Setup and portable SHA manifest, application bytes')

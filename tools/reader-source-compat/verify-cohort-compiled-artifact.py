"""TEST ONLY. Verify independent same-run GitHub producer metadata + exact binary archive.
The caller uses authenticated read-only GitHub Actions API responses and obtains the two
expected digests and artifact ID from the exact successful producer job outputs.
No access to a provider origin or executable launch here.
"""
import hashlib,json,pathlib,re,stat,sys,zipfile
archive,meta,runmeta,jobs,out=map(pathlib.Path,sys.argv[1:6])
artifact_id,archive_sha,receipt_sha,source,tree,marker,run,attempt=sys.argv[6:]
assert re.fullmatch(r'[0-9]+',artifact_id) and re.fullmatch(r'[0-9]+',run) and re.fullmatch(r'[0-9]+',attempt)
assert all(re.fullmatch(r'[a-f0-9]{64}',s) for s in (archive_sha,receipt_sha))
assert all(re.fullmatch(r'[a-f0-9]{40}',s) for s in (source,tree,marker))
a=json.loads(meta.read_bytes());r=json.loads(runmeta.read_bytes());j=json.loads(jobs.read_bytes())
assert a['id']==int(artifact_id) and a['name']==f'thin-native-cohort-compiled-{run}-{attempt}' and not a['expired']
assert a['workflow_run']['id']==int(run) and a['workflow_run']['head_sha']==marker
assert a['digest']=='sha256:'+archive_sha and 0<a['size_in_bytes']<=512*1024*1024
assert r['id']==int(run) and r['run_attempt']==int(attempt) and r['head_sha']==marker
assert r['repository']['full_name']=='G1NYU/TSUGI'
ALLOWED_DLLS=frozenset() # Exact independently reviewed selected QA requires no staged DLLs.
producer,=[x for x in j['jobs'] if x['name']=='Compile exact cohort native QA']
assert producer['run_id']==int(run) and producer['head_sha']==marker and producer['status']=='completed' and producer['conclusion']=='success' and producer.get('run_attempt',int(attempt))==int(attempt)
assert archive.stat().st_size==a['size_in_bytes']
with archive.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==archive_sha
out.mkdir()
with zipfile.ZipFile(archive) as z:
    names=set();total=0
    for info in z.infolist():
        name=info.filename
        assert name=='compiled-receipt.json' or name=='tsugi_core_test.exe' or name in ALLOWED_DLLS
        assert not info.is_dir() and not info.flag_bits&1 and not stat.S_ISLNK(info.external_attr>>16) and name.lower() not in names
        names.add(name.lower());total+=info.file_size
        assert 0<info.file_size<=512*1024*1024 and total<=768*1024*1024 and len(names)<=32
    assert 'compiled-receipt.json' in names and 'tsugi_core_test.exe' in names
    assert z.getinfo('compiled-receipt.json').file_size<=64*1024
    receipt=z.read('compiled-receipt.json');assert len(receipt)<=64*1024 and hashlib.sha256(receipt).hexdigest()==receipt_sha
    doc=json.loads(receipt)
    assert doc['format']==1 and doc['source']==source and doc['tree']==tree and doc['marker']==marker and doc['run']==run and doc['run_attempt']==attempt and doc['negativeTestsPassed'] is True
    assert len(doc['files'])==len(names)-1 and len({f['name'].lower() for f in doc['files']})==len(doc['files'])
    assert {f['name'].lower() for f in doc['files']}|{'compiled-receipt.json'}==names
    for row in doc['files']:
        name=row['name'];assert name=='tsugi_core_test.exe' or name in ALLOWED_DLLS
        info=z.getinfo(name);assert row['size']==info.file_size and re.fullmatch(r'[a-f0-9]{64}',row['sha256'])
        h=hashlib.sha256();length=0
        with z.open(info) as src,(out/name).open('xb') as dest:
            while b:=src.read(1024*1024):
                length+=len(b);assert length<=row['size'];h.update(b);dest.write(b)
        assert length==row['size'] and h.hexdigest()==row['sha256']
    with (out/'compiled-receipt.json').open('xb') as f:f.write(receipt)
print(f'EXACT_SAME_RUN_COMPILED_COHORT_ARTIFACT artifact={artifact_id} run={run}')

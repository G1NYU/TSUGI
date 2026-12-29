import hashlib, json, os, pathlib, re, subprocess, sys, tempfile, zipfile
from pathlib import PurePosixPath as P
pins=json.load(open(sys.argv[1])); archive=sys.argv[2]
repo='G1NYU/TSUGI'; commit='8b79133b7e371519ff51ea87fbfff5c75145109b'; run=52622803350
ref='refs/heads/research/tsugi-1.1.10-test'; version='1.1.10'
assert pins['format']==1 and pins['fixture_only'] is False and pins['commit']==commit and pins['run_id']==run
def api(path):
    return json.loads(subprocess.check_output(['gh','api','repos/'+repo+'/'+path]))
def artifact(artifact_id, name, sha, r=run, c=commit):
    a=api('actions/artifacts/'+str(artifact_id))
    assert a['id']==int(artifact_id) and a['name']==name and a['digest']=='sha256:'+sha and not a['expired']
    assert a['workflow_run']['id']==int(r) and a['workflow_run']['head_sha']==c
    return a
def hash_stream(stream,dest=None):
    h=hashlib.sha256()
    for chunk in iter(lambda:stream.read(1024*1024),b''):
        h.update(chunk)
        if dest: dest.write(chunk)
    return h.hexdigest()
def fetch(a,path):
    subprocess.run(['curl','--fail','--silent','--show-error','--location','--retry','2','-H','Authorization: Bearer '+os.environ['GH_TOKEN'],'-H','Accept: application/vnd.github+json','-o',path,'https://api.github.com/repos/'+repo+'/actions/artifacts/'+str(a['id'])+'/zip'],check=True)
    with open(path,'rb') as f: assert hash_stream(f)==a['digest'].split(':',1)[1]
with open(archive,'rb') as f: assert hash_stream(f)==pins['artifact_sha256']
r=api('actions/runs/'+str(run))
assert r['head_sha']==commit and r['head_branch']==ref.removeprefix('refs/heads/') and r['conclusion']=='failure'
jobs=api('actions/runs/'+str(run)+'/jobs?per_page=100')['jobs']
actual={x['name']:x for x in jobs}
assert len(actual)==len(jobs)
for name in ['gate','machine-helper','web','installer-compile','native']+[f'renderer-shards ({i})' for i in range(6)]:
    assert actual[name]['conclusion']=='success',name
assert actual['package']['conclusion']=='failure'
arun=api('actions/runs/'+str(pins['artifact_run_id']))
assert arun['head_sha']==pins['artifact_commit'] and arun['head_branch']==pins['artifact_ref'] and arun['conclusion']=='success'
ajob=api('actions/jobs/'+str(pins['artifact_job_id']))
assert ajob['run_id']==pins['artifact_run_id'] and ajob['name']==pins['artifact_job_name'] and ajob['conclusion']=='success'
artifact(pins['artifact_id'],pins['artifact_name'],pins['artifact_sha256'],pins['artifact_run_id'],pins['artifact_commit'])
assert pins['artifact_commit']=='7e6682fdc805e782ad8f3fc4950527ba6dd3f9cb' and pins['artifact_run_id']==52630546596 and pins['artifact_ref']=='research/tsugi-1.1.10-test-package-recovery-2'
assert pins['artifact_name']=='tsugi-v1.1.10-test-windows-x64'
recovery_jobs=api('actions/runs/'+str(pins['artifact_run_id'])+'/jobs?per_page=100')['jobs']
assert {x['name']:x['conclusion'] for x in recovery_jobs}=={'parse-gate':'success','package':'success'}
diff=api('compare/'+commit+'...'+pins['artifact_commit'])
assert diff['status']=='ahead' and diff['base_commit']['sha']==commit and diff['merge_base_commit']['sha']==commit and diff['behind_by']==0 and diff['ahead_by']==1
assert {x['filename'] for x in diff['files']}=={'.github/workflows/tsugi-1.1.10-test-package-recovery.yml','packages/desktop/scripts/test-tsugi-installer.ps1'}
assert api('contents/packages/desktop/scripts/test-tsugi-installer.ps1?ref='+commit)['sha']=='719edee597a9b32756f15fbb9f9e80bd2fc4e5a6'
assert api('contents/packages/desktop/scripts/test-tsugi-installer.ps1?ref='+pins['artifact_commit'])['sha']=='cae20d8c94573152789d15ba1810a24558fed803'
latest=api('releases/latest')
assert latest['tag_name']=='v1.1.9' and latest['draft'] is False and latest['prerelease'] is False
assert {x['name']:x['digest'] for x in latest['assets']}=={'Tsugi-windows-x64.zip':'sha256:9327db7e9b8ef0f20b006136067f873e0a77fe25ac77e3c0603e74a829142d49','Tsugi-windows-x64-setup.exe':'sha256:08b86fca3199f9736dc2e8a98d68f8bfcdca2054123d20bbd0860870835e1da4','SHA256SUMS.txt':'sha256:3e225809ca387891c7b61303bf1605f1d7140133d5d3adc47dc2af47aeab63eb'}
tag=api('git/ref/tags/v1.1.9')
assert tag['object']['sha']=='6f9630ef8d07460fccd123c4ffadcbcb22308713' and tag['object']['type']=='commit'
branch=api('git/ref/heads/research/tsugi-1.1.10-test')
assert branch['object']['type']=='commit' and branch['object']['sha']==commit
with zipfile.ZipFile(archive) as outer:
    names=outer.namelist()
    assert len({n.lower().rstrip('/') for n in names})==len(names)
    assert all(not n.startswith('/') and '\\' not in n and '..' not in P(n).parts for n in names)
    def unique(leaf):
        p=[n for n in names if P(n).name==leaf and not n.endswith('/')]
        assert len(p)==1,(leaf,p)
        return p[0]
    def j(path): return json.loads(outer.read(path).decode('utf-8-sig'))
    def byname(leaf): return j(unique(leaf))
    def sha(name,dest=None):
        with outer.open(name) as f:return hash_stream(f,dest)
    setup=unique('Tsugi-windows-x64-setup.exe'); portable=unique('Tsugi-windows-x64.zip'); sums=unique('SHA256SUMS.txt')
    setup_sha=sha(setup); sums_bytes=outer.read(sums); sums_sha=hashlib.sha256(sums_bytes).hexdigest()
    declared=sums_bytes.decode('ascii').splitlines()
    assert len(declared)==2 and declared[0]==setup_sha+'  Tsugi-windows-x64-setup.exe'
    m=re.fullmatch(r'([0-9a-f]{64})  Tsugi-windows-x64\.zip',declared[1]); assert m
    zip_sha=m.group(1)
    if pins.get('setup_sha256'): assert setup_sha==pins['setup_sha256']
    if pins.get('sums_sha256'): assert sums_sha==pins['sums_sha256']
    if pins.get('zip_sha256'): assert zip_sha==pins['zip_sha256']
    assert not any(P(n).name in ['FIXTURE-ONLY.json','NATIVE-FIXTURE-INFO.json'] for n in names)
    info=byname('INSTALLER-INFO.json'); helper=byname('MACHINE-HELPER-INFO.json'); inputs=byname('PACKAGE-INPUTS-INFO.json')
    recovery=byname('PACKAGE-RECOVERY-INFO.json')
    assert recovery['format']==1 and recovery['repository']==repo and recovery['original_source_commit']==commit and recovery['original_source_tree']=='31d642892e1cfde272fdbbbd186eee2198707cd1' and recovery['original_source_ref']==ref and str(recovery['original_run'])==str(run) and str(recovery['original_run_attempt'])=='1' and str(recovery['original_packaging_job'])=='162855326094'
    assert recovery['recovery_commit']==pins['artifact_commit'] and recovery['recovery_tree']=='d3ff4c84ded22fe10f42ce4d8a71933cbe3da007' and str(recovery['recovery_run'])==str(pins['artifact_run_id']) and str(recovery['recovery_run_attempt'])==str(arun['run_attempt']) and recovery['recovery_ref']=='refs/heads/'+pins['artifact_ref']
    assert recovery['original_test_blob']=='719edee597a9b32756f15fbb9f9e80bd2fc4e5a6' and recovery['corrected_test_blob']=='cae20d8c94573152789d15ba1810a24558fed803' and recovery['product_source_unchanged'] is True and recovery['windows_ast_parsed'] is True
    for prefix in ['native','machine_helper','renderer','corresponding_source']:
        assert str(recovery[prefix+'_artifact_id'])==str(inputs[prefix+'_artifact_id']) and recovery[prefix+'_artifact_sha256']=='sha256:'+inputs[prefix+'_artifact_sha256']
    assert info['repository']==repo and info['commit']==commit and info['tag']=='v'+version and str(info['run_id'])==str(run) and str(info['run_attempt'])==str(r['run_attempt'])
    assert info['architecture']=='windows-x64' and info['installer_sha256']==setup_sha and info['portable_payload_sha256']==zip_sha
    assert info['machine_launcher_protocol']==1 and info.get('machine_fixture_only',False) is False
    assert helper['repository']==repo and helper['commit']==commit and helper['ref']==ref and helper['releaseVersion']==version and helper['architecture']=='windows-x64' and str(helper['run_id'])==str(run)
    helper_sha=helper['machine_updater_sha256']; assert re.fullmatch(r'[0-9a-f]{64}',helper_sha)
    assert helper['machine_fixture_only'] is False and helper_sha==info['machine_updater_sha256']
    if pins.get('helper_sha256'): assert helper_sha==pins['helper_sha256']
    imports={x.lower() for x in helper['machine_static_imports']}
    allowed={'advapi32.dll','api-ms-win-core-synch-l1-2-0.dll','bcrypt.dll','bcryptprimitives.dll','kernel32.dll','ntdll.dll','ole32.dll','shell32.dll','ws2_32.dll'}
    assert imports and imports<=allowed,imports
    assert inputs['format']==1 and inputs['repository']==repo and inputs['source_commit']==commit and str(inputs['run'])==str(run)
    assert inputs['fresh_native_and_renderer'] is True and inputs['machine_fixture_only'] is False and inputs['machine_helper_sha256']==helper_sha and sorted(inputs['browser_shards'])==list(range(6))
    for prefix,name in [('native','kai-native-stage'),('machine_helper','kai-normal-machine-helper'),('renderer','kai-validated-renderer'),('corresponding_source','kai-aria2-corresponding-source')]:
        artifact(inputs[prefix+'_artifact_id'],name,inputs[prefix+'_artifact_sha256'])
    assert inputs['media_source_commit']=='1c86d883ddc2741b07ac944802d8e53814ffc455' and str(inputs['media_source_run'])=='52539086425' and str(inputs['media_artifact_id'])=='18151809542' and inputs['media_artifact_sha256']=='81753571d529d9371174ce81a60ce4daea889abe63366b1a421f79851d4e61c6' and inputs['verified_media_files']>0
    artifact(inputs['media_artifact_id'],'kai-media-tools',inputs['media_artifact_sha256'],inputs['media_source_run'],inputs['media_source_commit'])
    for i in range(6):
        found=api('actions/runs/'+str(run)+'/artifacts?name=kai-browser-evidence-shard-'+str(i))['artifacts']
        assert len(found)==1 and not found[0]['expired'] and found[0]['workflow_run']['head_sha']==commit and found[0]['digest'].startswith('sha256:')
    machine_paths=[n for n in names if n.endswith('native-machine-install/normal-machine-install.log')]
    assert len(machine_paths)==1
    machine=outer.read(machine_paths[0]).decode('utf-8-sig','replace')
    for needle in ['PASS: actual default protected machine installation','PASS same-version normal protected machine repair','PASS: preserved data upgrading TSUGI 1.1.9 to 1.1.10']: assert needle in machine
    mig=byname('final-nondiagnostic-migration.json')
    assert mig['result']=='passed' and mig['source_commit']==commit and mig['source_ref']==ref and str(mig['source_run'])==str(run) and mig['version']==version and mig['stable_ready_ms']>0 and mig['native_pid']>0
    for lane in ['migration','current-helper','fresh-repair','manual','1.1.8-repair','current-repair','older']:
        paths=[n for n in names if n.endswith('native-install-'+lane+'/standard-token.json')]
        assert len(paths)==1,lane
        tok=j(paths[0]); assert tok['admin'] is False and tok['sid'].startswith('S-1-5-21-') and tok['station']=='WinSta0' and tok['desktop']=='Default' and tok['profile'] and tok['localAppData']
    launch=byname('NATIVE-LAUNCH-INFO.json')
    assert launch['sourceCommit']==commit and launch['releaseVersion']==version and launch['payloadSha256']==zip_sha and launch['visibleNativeWindow'] and launch['freshPortableProfile']
    visual=byname('INSTALLER-VISUAL-INFO.json')
    assert visual['sourceCommit']==commit and visual['installerSha256']==setup_sha and visual['actualInteractiveInstaller'] and visual['dpi']>=96 and 25<=visual['percent']<=85
    with tempfile.TemporaryFile() as temp:
        assert sha(portable,temp)==zip_sha
        temp.seek(0)
        with zipfile.ZipFile(temp) as inner:
            files=inner.namelist()
            assert len({n.rstrip('/').lower() for n in files})==len(files)
            assert all(not n.startswith('/') and '\\' not in n and '..' not in P(n).parts for n in files)
            b=json.loads(inner.read('BUILD-INFO.json').decode('utf-8-sig'))
            assert b['repository']==repo and b['commit']==commit and b['ref']==ref and b['releaseVersion']==version and str(b['run_id'])==str(run)
            assert type(b['machine_launcher_protocol']) is int and b['machine_launcher_protocol']==1 and type(b['launcher_protocol']) is int and b['launcher_protocol']==1 and b.get('machine_fixture_only',False) is False
            assert b['architecture']=='windows-x64' and b['distribution']=='tsugi' and b['edition']=='kai' and b['package_format']==1 and inner.read('.portable')==b''
            assert not any(P(n).name.lower()=='tsugimachineupdater.exe' or P(n).name.startswith('.tsugi-machine-') or P(n).name in ('.tsugi-versioned-machine','.tsugi-installed','.tsugi-versions') for n in files)
            app_sha=hashlib.sha256(inner.read('current/Tsugi.exe')).hexdigest()
            if pins.get('app_sha256'): assert app_sha==pins['app_sha256']
    with tempfile.TemporaryDirectory() as td:
        hpath=str(pathlib.Path(td)/'helper.zip')
        ha=artifact(inputs['machine_helper_artifact_id'],'kai-normal-machine-helper',inputs['machine_helper_artifact_sha256'])
        fetch(ha,hpath)
        with zipfile.ZipFile(hpath) as hz:
            exe=[n for n in hz.namelist() if P(n).name=='TsugiMachineUpdater.exe']; assert len(exe)==1
            assert hashlib.sha256(hz.read(exe[0])).hexdigest()==helper_sha
    print('PASS independently exact normal no-fixture release candidate',commit)
    print('CANONICAL RELEASE SHA256 setup='+setup_sha+' portable='+zip_sha+' sums='+sums_sha+' helper='+helper_sha+' app='+app_sha)
    report={'source_commit':commit,'source_run':run,'recovery_run':pins['artifact_run_id'],'recovery_commit':pins['artifact_commit'],'package_artifact_id':pins['artifact_id'],'fixture_only':False,'assets':{'Tsugi-windows-x64-setup.exe':{'size':outer.getinfo(setup).file_size,'sha256':setup_sha},'Tsugi-windows-x64.zip':{'size':outer.getinfo(portable).file_size,'sha256':zip_sha},'SHA256SUMS.txt':{'size':len(sums_bytes),'sha256':sums_sha}},'machine_helper_sha256':helper_sha,'app_sha256':app_sha,'result':'passed'}
    pathlib.Path(sys.argv[3]).write_text(json.dumps(report,indent=2)+'\n')

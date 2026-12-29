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
assert r['head_sha']==commit and r['head_branch']==ref.removeprefix('refs/heads/') and r['conclusion']=='success'
jobs=api('actions/runs/'+str(run)+'/jobs?per_page=100')['jobs']
actual={x['name']:x for x in jobs}
assert len(actual)==len(jobs)
for name in ['gate','machine-helper','web','installer-compile','native','package']+[f'renderer-shards ({i})' for i in range(6)]:
    assert actual[name]['conclusion']=='success',name
assert actual['package']['id']==pins['artifact_job_id']
artifact(pins['artifact_id'],'tsugi-v1.1.10-test-windows-x64',pins['artifact_sha256'])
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
    assert setup_sha==pins['setup_sha256']
    declared=sums_bytes.decode('ascii').splitlines()
    assert len(declared)==2 and declared==[setup_sha+'  Tsugi-windows-x64-setup.exe',pins['zip_sha256']+'  Tsugi-windows-x64.zip']
    assert not any(P(n).name in ['FIXTURE-ONLY.json','RECOVERY-INFO.json','NATIVE-FIXTURE-INFO.json'] for n in names)
    info=byname('INSTALLER-INFO.json'); helper=byname('MACHINE-HELPER-INFO.json'); inputs=byname('PACKAGE-INPUTS-INFO.json')
    assert info['repository']==repo and info['commit']==commit and info['tag']=='v'+version and str(info['run_id'])==str(run) and str(info['run_attempt'])==str(r['run_attempt'])
    assert info['architecture']=='windows-x64' and info['installer_sha256']==setup_sha and info['portable_payload_sha256']==pins['zip_sha256']
    assert info['machine_launcher_protocol']==1 and info.get('machine_fixture_only',False) is False
    assert helper['repository']==repo and helper['commit']==commit and helper['ref']==ref and helper['releaseVersion']==version and helper['architecture']=='windows-x64' and str(helper['run_id'])==str(run)
    assert helper['machine_fixture_only'] is False and helper['machine_updater_sha256']==pins['helper_sha256']==info['machine_updater_sha256']
    imports={x.lower() for x in helper['machine_static_imports']}
    allowed={'advapi32.dll','api-ms-win-core-synch-l1-2-0.dll','bcrypt.dll','bcryptprimitives.dll','kernel32.dll','ntdll.dll','ole32.dll','shell32.dll','ws2_32.dll'}
    assert imports and imports<=allowed,imports
    assert inputs['format']==1 and inputs['repository']==repo and inputs['source_commit']==commit and str(inputs['run'])==str(run)
    assert inputs['fresh_native_and_renderer'] is True and inputs['machine_fixture_only'] is False and inputs['machine_helper_sha256']==pins['helper_sha256'] and sorted(inputs['browser_shards'])==list(range(6))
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
    assert launch['sourceCommit']==commit and launch['releaseVersion']==version and launch['payloadSha256']==pins['zip_sha256'] and launch['visibleNativeWindow'] and launch['freshPortableProfile']
    visual=byname('INSTALLER-VISUAL-INFO.json')
    assert visual['sourceCommit']==commit and visual['installerSha256']==setup_sha and visual['actualInteractiveInstaller'] and visual['dpi']>=96 and 25<=visual['percent']<=85
    with tempfile.TemporaryFile() as temp:
        assert sha(portable,temp)==pins['zip_sha256']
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
    with tempfile.TemporaryDirectory() as td:
        hpath=str(pathlib.Path(td)/'helper.zip')
        ha=artifact(inputs['machine_helper_artifact_id'],'kai-normal-machine-helper',inputs['machine_helper_artifact_sha256'])
        fetch(ha,hpath)
        with zipfile.ZipFile(hpath) as hz:
            exe=[n for n in hz.namelist() if P(n).name=='TsugiMachineUpdater.exe']; assert len(exe)==1
            assert hashlib.sha256(hz.read(exe[0])).hexdigest()==pins['helper_sha256']
    print('PASS independently exact normal no-fixture release candidate',commit)
    print('CANONICAL RELEASE SHA256 setup='+setup_sha+' portable='+pins['zip_sha256']+' sums='+sums_sha+' helper='+pins['helper_sha256']+' app='+app_sha)
    report={'source_commit':commit,'source_run':run,'package_artifact_id':pins['artifact_id'],'fixture_only':False,'assets':{'Tsugi-windows-x64-setup.exe':{'size':outer.getinfo(setup).file_size,'sha256':setup_sha},'Tsugi-windows-x64.zip':{'size':outer.getinfo(portable).file_size,'sha256':pins['zip_sha256']},'SHA256SUMS.txt':{'size':len(sums_bytes),'sha256':sums_sha}},'machine_helper_sha256':pins['helper_sha256'],'app_sha256':app_sha,'result':'passed'}
    pathlib.Path(sys.argv[3]).write_text(json.dumps(report,indent=2)+'\n')

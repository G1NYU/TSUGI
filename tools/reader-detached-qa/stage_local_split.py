"""QA-only derived immutable host split; exact accepted producer bytes; no network."""
from pathlib import Path
import io, json, zipfile, hashlib, sys, stat
from verify_pack import verify, PINS, sha

HERE=Path(__file__).resolve().parent
OLD_SHA='de6ceaebaa44686fc540d1283b4e34df9a17a07fea2dc4c50498709c9d49a240'
OLD_SIZE=17987354
PREFIX='org/tsugi/reader/redo/'
HOST_TYPES={'CatalogueMode','TitleSummary','SavedTitle','CatalogueBatch','ChapterSummary','TitleDetails','PageSet','PageBytes','DesktopLoaderContext','RedoSourceSession','RedoSessionProtocol','RedoSessionMain','MangaDexTransport','RedoPublicTransport','ImageFailure','RedoImageException','RedoBrowserVerificationException'}
DEPENDENCIES={'annotation-jvm-1.9.1.jar','annotations-23.0.0.jar','collection-jvm-1.5.0.jar','json-20240303.jar','jsoup-1.21.2.jar','kotlin-stdlib-2.2.10.jar','kotlinx-coroutines-core-jvm-1.10.2.jar','okhttp-jvm-5.1.0.jar','okio-jvm-3.16.0.jar'}

def require(ok, message):
 if not ok: raise ValueError(message)
def stage(old_path, pack_path, platform, destination):
 proof=verify(pack_path,platform)
 require(old_path.stat().st_size==OLD_SIZE and not old_path.is_symlink(),'old artifact size/type')
 data=old_path.read_bytes();require(sha(data)==OLD_SHA,'old artifact digest')
 require(not destination.exists(),'exclusive stage root')
 # Do not extract arbitrary ZIP paths; consume only exact verified member names.
 with zipfile.ZipFile(io.BytesIO(data)) as old,zipfile.ZipFile(pack_path) as pack:
  require(old.testzip() is None,'old asset ZIP CRC')
  oldjars={Path(n).name:n for n in old.namelist() if n.startswith('reader-redo/jars/') and n.endswith('.jar')}
  require(set(oldjars)==DEPENDENCIES|{'kotatsu-parsers-1.0.jar','tsugi-redo-inventory.jar'},'old runtime exact JAR set')
  receipt=json.loads(pack.read('receipt.json'))
  deps={n:old.read(oldjars[n]) for n in sorted(DEPENDENCIES)}
  for n,b in deps.items():
   matches=[k for k,v in receipt['dependency_receipt'].items() if v==sha(b) and k.endswith('/'+n)]
   require(len(matches)==1,'runtime dependency mismatch: '+n)
  with zipfile.ZipFile(io.BytesIO(old.read(oldjars['kotatsu-parsers-1.0.jar']))) as mono:
   classes={n:mono.read(n) for n in mono.namelist() if n.endswith('.class')}
  require(all(n in classes and sha(classes[n])==h for n,h in receipt['contract_classes'].items()),'old/new contract class mismatch')
  host={n:b for n,b in classes.items() if n.startswith(PREFIX)}
  required={PREFIX+'host/'+n+'.class' for n in HOST_TYPES}|{PREFIX+'SourceDescriptors.class'}
  require(len(host)==54 and required<=host.keys(),'old host class set')
  for n in host:
   suffix=n[len(PREFIX):]
   require((suffix.startswith('host/') and suffix[len('host/'):].removesuffix('.class').split('$',1)[0] in HOST_TYPES)
       or suffix.removesuffix('.class').split('$',1)[0]=='SourceDescriptors','unexpected TSUGI host class')
  destination.mkdir()
  immutable=destination/'host';immutable.mkdir()
  packs=destination/'packs';packs.mkdir()
  # Fixed timestamp/order and exact old host class bytes. No old parser contract,
  # implementation, module metadata or resources in this derived QA-only JAR.
  with zipfile.ZipFile(immutable/'tsugi-redo-host.jar','x',compression=zipfile.ZIP_DEFLATED) as out:
   for n,b in sorted(host.items()):
    info=zipfile.ZipInfo(n,date_time=(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;out.writestr(info,b)
  for n,b in deps.items():(immutable/n).write_bytes(b)
  (immutable/'tsugi-redo-gate.jar').write_bytes(old.read('reader-redo/tsugi-redo-gate.jar'))
  (immutable/'tsugi-redo-inventory.jar').write_bytes(old.read(oldjars['tsugi-redo-inventory.jar']))
  (immutable/'contract.jar').write_bytes(pack.read('contract.jar'))
  (packs/'bundle-classes.jar').write_bytes(pack.read('bundle-classes.jar'))
  cp=[immutable/'tsugi-redo-gate.jar',immutable/'tsugi-redo-host.jar',immutable/'tsugi-redo-inventory.jar',
      immutable/'contract.jar',*[immutable/n for n in sorted(deps)],packs/'bundle-classes.jar']
  # One explicit owner of every host, contract and parser class.
  owners={}
  for p in cp:
   with zipfile.ZipFile(p) as z:
    require(z.testzip() is None,'staged CRC')
    for n in z.namelist():
     if n.endswith('.class') and (n.startswith(PREFIX) or n.startswith('org/koitharu/kotatsu/parsers/')):
      require(n not in owners,'duplicate engine class')
      owners[n]=p.name
  require(all(owners[n]=='tsugi-redo-host.jar' for n in host),'host ownership')
  require(all(owners[n]=='contract.jar' for n in receipt['contract_classes']),'contract ownership')
  require(all(owners[n]=='bundle-classes.jar' for n in receipt['bundle_classes']),'parser ownership')
  result={'kind':'QA-only-derived-host','oldArtifactSha256':OLD_SHA,'pack':proof,'hostClassHashes':{n:sha(b) for n,b in sorted(host.items())},
          'classpath':[{'path':str(p.relative_to(destination)),'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in cp]}
  (destination/'stage-receipt.json').write_text(json.dumps(result,sort_keys=True,indent=2)+'\n')
  return result
if __name__=='__main__':
 result=stage(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3],Path(sys.argv[4]))
 print('SPLIT PASS',result['pack']['platform'],len(result['hostClassHashes']),'host classes',len(result['classpath']),'exact classpath entries')

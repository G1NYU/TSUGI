"""Isolated verifier for the exact reviewed hosted Redo pack; not a downloader/loader."""
from pathlib import Path
import hashlib, io, json, stat, zipfile

SOURCE='84b9c53dc83c8cbd5d6dfccb488cf47f45262714'
TREE='df4d75a8865168da2a6455563fec4d3cc72038d9'
API_BLOB='a35730df43b2cbca456f6d0b7d1434ac230ac8d3'
INVENTORY='0b83d8a56be873b03be0cf622cfd2cc633487cd17b38c9c95165281bef448c55'
CONTRACT='f230b3312d8b02fb7e1244f4cedbae7b9a33195c176b18ad352faf0586dabe6d'
DEPS='149c9940c81e0a3768023a219c43b6627138c28c4eb258033eb157dc4895cacc'
RUN='53138345852'; WORKFLOW='dc1fda588163852b3f698bf2b3442b327ddc2600'
# Exact platform-specific artifact pins from successful reviewed producer. A future
# signed TSUGI release manifest must authorize these values, not the pack itself.
PINS={
 'linux':(10439885,'9b2eb2f7dbc24444885ec3880f90616f424b2f81bbd35e633b332d1131a87e5b',10939679,'44749c17d90eec923d753593bc5982eb0f7d0774e29c5248a8aa6bc6da9f9bff','5df499896e05224d61a6e2aadb58be9b43285f9643c6401af4322553c8deb13e'),
 'win32':(10439542,'e0d362e0b1b182f4614fa25d3e2f74b101584d9eecf30572cc41cd75f15f0373',10939390,'835bfb9b72e2e898743efdacb797f80036821d986a569370eda18e9b7d148f10','78f3383def5af419b25d8e528853620f13d9e430f101253e0facfee37614ec17'),
}
def sha(data): return hashlib.sha256(data).hexdigest()
def require(ok, reason):
 if not ok: raise ValueError(reason)
def unique_json(data):
 def pairs(items):
  result={}
  for k,v in items:
   require(k not in result,'duplicate receipt key');result[k]=v
  return result
 return json.loads(data,object_pairs_hook=pairs)

def checked_entries(z, max_total, max_entries):
 infos=z.infolist(); names=set(); total=0
 require(0<len(infos)<=max_entries,'entry count')
 for i in infos:
  name=i.filename
  mode=(i.external_attr>>16)&0xffff
  require(name not in names and name and not name.startswith('/') and '\\' not in name
          and ':' not in name and not any(x in ('.','..','') for x in name.rstrip('/').split('/'))
          and not stat.S_ISLNK(mode) and not (i.flag_bits&1),'unsafe/duplicate entry')
  names.add(name);total+=i.file_size
  require(total<=max_total,'expanded bytes')
 require(z.testzip() is None,'ZIP CRC')
 return infos

def checked_jar(data, expected_classes, expected_nonclass):
 classes={}; nonclasses=[]
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  for i in checked_entries(z,32*1024*1024,6000):
   if i.is_dir():continue
   b=z.read(i)
   if i.filename.endswith('.class'):
    require(i.filename.startswith('org/koitharu/kotatsu/parsers/') and b[:4]==b'\xca\xfe\xba\xbe'
            and len(b)>=8 and 45<=int.from_bytes(b[6:8],'big')<=61,'invalid JVM class')
    classes[i.filename]=sha(b)
   else:
    nonclasses.append(i.filename)
  require(classes==expected_classes and sorted(nonclasses)==expected_nonclass,'class or resource manifest mismatch')
  require(z.read('META-INF/MANIFEST.MF')==b'Manifest-Version: 1.0\r\n\r\n','manifest not plain')
 return classes

def verify(path, platform):
 require(platform in PINS,'unknown platform')
 size, outer, bundle_size,bundle_digest,receipt_digest=PINS[platform]
 require(path.is_file() and not path.is_symlink() and path.stat().st_size==size,'pack size/type')
 data=path.read_bytes();require(len(data)==size and sha(data)==outer,'pack digest/platform')
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  infos=checked_entries(z,16*1024*1024,3)
  require({i.filename for i in infos}=={'contract.jar','bundle-classes.jar','receipt.json'},'exact pack entries')
  c,b,r=(z.read(n) for n in ('contract.jar','bundle-classes.jar','receipt.json'))
 require(len(c)==111001 and sha(c)==CONTRACT and len(b)==bundle_size and sha(b)==bundle_digest and sha(r)==receipt_digest,'inner digest')
 receipt=unique_json(r)
 expected={'source':SOURCE,'tree':TREE,'api_blob':API_BLOB,'platform':platform,'run_id':RUN,'run_attempt':'1',
           'workflow_sha':WORKFLOW,'inventory_sha256':INVENTORY,'source_count':1408,'broken_flag':390,
           'same_host_reproduced':True,'contract_sha256':CONTRACT,'bundle_sha256':bundle_digest}
 require(all(receipt.get(k)==v for k,v in expected.items()),'receipt provenance')
 require(len(receipt['dependency_receipt'])==245 and sha(json.dumps(receipt['dependency_receipt'],sort_keys=True,separators=(',',':')).encode())==DEPS,'dependency closure')
 cm=checked_jar(c,receipt['contract_classes'],['META-INF/MANIFEST.MF','META-INF/kotatsu-parsers_contract.kotlin_module'])
 bm=checked_jar(b,receipt['bundle_classes'],['META-INF/MANIFEST.MF'])
 prefix='org/koitharu/kotatsu/parsers/'
 require(len(cm)==66 and len(bm)==4631 and not cm.keys()&bm.keys()
         and prefix+'ParsersBundle.class' in cm and prefix+'core/ParsersBundleImpl.class' in bm
         and prefix+'model/MangaParserSource.class' in bm,'contract/implementation split')
 return {'platform':platform,'revision':SOURCE,'apiBlob':API_BLOB,'contractSha256':CONTRACT,
         'bundleSha256':bundle_digest,'receiptSha256':receipt_digest,'inventorySha256':INVENTORY,
         'contractClasses':len(cm),'bundleClasses':len(bm),'sourceCount':1408,'upstreamBroken':390,
         'dependencyReceiptSha256':DEPS}
if __name__=='__main__':
 import sys
 print(json.dumps(verify(Path(sys.argv[1]),sys.argv[2]),sort_keys=True,indent=2))

"""QA only: acquire exact official signed CODE distribution before isolation.
Never contact the provider origins, download chapter content or run code here.
"""
import hashlib,json,pathlib,sys,urllib.request,urllib.error,urllib.parse,re
# Exact local authored plan; only immutable official GitHub CODE distribution.
root=pathlib.Path(sys.argv[1]).resolve();shard=int(sys.argv[2]);assert 0<=shard<10
offline=pathlib.Path(sys.argv[3]).resolve() if len(sys.argv)==4 else None
INDEX='https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.json'
SIGNER='9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2'
plan_bytes=(pathlib.Path(__file__).parent/'cohort-plan.json').read_bytes()
assert hashlib.sha256(plan_bytes).hexdigest()=='740ad90595157257d236079486df6b6605585c94381de46e896b6a512eaadb16'
plan=json.loads(plan_bytes); assert plan['fixture_only'] and len(plan['cases'])==51
root.mkdir()
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw): return None
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
def open_url(url):
    return opener.open(urllib.request.Request(url,headers={'User-Agent':'TSUGI-owned-qa-distribution','Accept':'application/vnd.github+json' if url.startswith('https://api.github.com/') else '*/*'}),timeout=45)
def exact(url,limit):
    with open_url(url) as r:
        if r.status!=200 or r.geturl()!=url: raise ValueError('unexpected distribution response')
        data=r.read(limit+1)
    if not data or len(data)>limit: raise ValueError('distribution response size')
    return data
def check(data,size,sha):
    if len(data)!=size or hashlib.sha256(data).hexdigest()!=sha: raise ValueError('immutable distribution pin mismatch')
def put(name,data):
    with (root/name).open('xb') as f:f.write(data)
def jar_bytes(url,name,size):
    try:
        return exact(url,size)
    except urllib.error.HTTPError as e:
        if e.code!=302: raise RuntimeError('JAR distribution unavailable') from None
        locations=e.headers.get_all('Location',[]);e.close()
        if len(locations)!=1: raise ValueError('unexpected signed asset location count')
        dest=locations[0];u=urllib.parse.urlsplit(dest)
        if len(dest)>16384 or not dest.isascii() or any(ord(c)<32 or c==' ' for c in dest) or u.scheme!='https' or u.netloc!='release-assets.githubusercontent.com' or u.fragment or not re.fullmatch(r'/github-production-release-asset/740717768/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}',u.path): raise ValueError('unapproved signed GitHub asset redirect')
        q=urllib.parse.parse_qs(u.query,strict_parsing=True)
        if any(len(v)!=1 or not v[0] or any(ord(c)<32 or ord(c)==127 for c in v[0]) for v in q.values()) or not {'sig','jwt','rscd','response-content-disposition'}<=q.keys(): raise ValueError('unapproved signed asset query')
        disposition='attachment; filename='+name
        if q['rscd']!=[disposition] or q['response-content-disposition']!=[disposition]: raise ValueError('signed asset filename mismatch')
        try:return exact(dest,size)
        except Exception:raise RuntimeError('signed asset retrieval failed') from None
index=(offline/'index.json').read_bytes() if offline else exact(INDEX,1891428)
check(index,1891428,plan['index_sha256'])
index_doc=json.loads(index);assert index_doc['signingKey']==SIGNER;put('index.json',index)
cached={}
for case in plan['cases']:
    if case['shard']!=shard:continue
    key,pkg,version,code,tag,release_id,asset_id,name,size,digest=(case[k] for k in ('source','package','version','version_code','release_tag','release_id','asset_id','filename','jar_size','jar_sha256'))
    assert re.fullmatch(r'-?[0-9]{1,19}',key) and re.fullmatch(r'tachiyomi-[a-zA-Z0-9._-]+[.]jar',name) and re.fullmatch(r'[a-z0-9-]+',tag)
    url=f'https://github.com/keiyoushi/extensions/releases/download/{tag}/{name}'
    row,=[x for x in index_doc['extensionList']['extensions'] if x['packageName']==pkg]
    ids=sorted(s['id'] for s in row['sources']);assert len(ids)==len(set(ids)) and ids==sorted(case['source_ids']) and key in ids
    assert row['versionCode']==str(code) and row['versionName']==version and row['extensionLib']=='1.6' and row['resources']['jarUrl']==url
    if tag not in cached:cached[tag]=(offline/'releases'/f'{tag}.json').read_bytes() if offline else exact('https://api.github.com/repos/keiyoushi/extensions/releases/tags/'+tag,8*1024*1024)
    release=cached[tag];doc=json.loads(release)
    assert doc['id']==release_id and doc['tag_name']==tag and not doc['draft'] and not doc['prerelease']
    a,=[a for a in doc['assets'] if a['name']==name or a['browser_download_url']==url]
    assert a['id']==asset_id and a['state']=='uploaded' and a['name']==name and a['browser_download_url']==url and a['size']==size and a['digest']=='sha256:'+digest
    jar=(offline/'jars'/f'{asset_id}.jar').read_bytes() if offline else jar_bytes(url,name,size)
    check(jar,size,digest);put(key+'-release.json',release);put(name,jar)
    print(f'EXACT_COHORT_CODE_DISTRIBUTION_STAGED source={key} asset={asset_id}')

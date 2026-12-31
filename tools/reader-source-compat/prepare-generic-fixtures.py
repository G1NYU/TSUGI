"""QA only: acquire exact official signed CODE distribution before isolation.
Never contact the provider origins, download chapter content or run code here.
"""
import hashlib,json,pathlib,sys,urllib.request,urllib.error,urllib.parse,re
root=pathlib.Path(sys.argv[1]).resolve();selected=sys.argv[2];assert selected in ("mangadex","comicgrowl");root.mkdir()
INDEX='https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.json'
SIGNER='9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2'
SPECS=[('mangadex','eu.kanade.tachiyomi.extension.all.mangadex','1.6.9','106009',62,'3c5dc47cad7fc87c8c078329b3138b66ddcd14c257a4f04e5c4b77401f008f45','19bb42f-0',500657898,957617080,'tachiyomi-all.mangadex-v1.6.9.jar',296212,'2248e0ac81be6c1fdf4314232191d5040ef1d53a27076b1457d4b544e2fe86b3'),
 ('comicgrowl','eu.kanade.tachiyomi.extension.all.comicgrowl','1.6.4','106004',1,'b18ef40bfd712e73afb6e5d073aaefe308bfb46a092ab3190ff80b0d23b478d9','c7833cf',499277988,950874201,'tachiyomi-all.comicgrowl-v1.6.4.jar',254544,'58498285b0dd059f32d60b6cc9ce296f0988b0d6cb37068ce40563806e02d4ed')]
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
index=exact(INDEX,1891428);check(index,1891428,'12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c')
index_doc=json.loads(index);assert index_doc['signingKey']==SIGNER;put('index.json',index)
for key,pkg,version,code,count,ids_sha,tag,release_id,asset_id,name,size,digest in SPECS:
    if key!=selected:continue
    url=f'https://github.com/keiyoushi/extensions/releases/download/{tag}/{name}'
    row,=[x for x in index_doc['extensionList']['extensions'] if x['packageName']==pkg]
    ids=sorted(s['id'] for s in row['sources']);assert len(ids)==len(set(ids))==count and hashlib.sha256(','.join(ids).encode()).hexdigest()==ids_sha
    assert row['versionCode']==code and row['versionName']==version and row['extensionLib']=='1.6' and row['resources']['jarUrl']==url
    release=exact('https://api.github.com/repos/keiyoushi/extensions/releases/tags/'+tag,8*1024*1024);doc=json.loads(release)
    assert doc['id']==release_id and doc['tag_name']==tag and not doc['draft'] and not doc['prerelease']
    a,=[a for a in doc['assets'] if a['name']==name or a['browser_download_url']==url]
    assert a['id']==asset_id and a['state']=='uploaded' and a['name']==name and a['browser_download_url']==url and a['size']==size and a['digest']=='sha256:'+digest
    jar=jar_bytes(url,name,size);check(jar,size,digest);put(key+'-release.json',release);put(name,jar)
    print(f'EXACT_GENERIC_CODE_DISTRIBUTION_STAGED package={key} sources={count}')

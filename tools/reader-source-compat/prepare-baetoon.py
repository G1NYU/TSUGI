"""QA only. Fetch exactly the immutable, official code distribution, no provider media."""
import hashlib,json,pathlib,sys,urllib.request,urllib.error,urllib.parse,re
ROOT=pathlib.Path(sys.argv[1]).resolve();ROOT.mkdir()
INDEX='https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.json'
RELEASE='https://api.github.com/repos/keiyoushi/extensions/releases/tags/19bb42f-0'
JAR='https://github.com/keiyoushi/extensions/releases/download/19bb42f-0/tachiyomi-en.baetoon-v1.6.1.jar'
NAME='tachiyomi-en.baetoon-v1.6.1.jar'
SHA='2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458'
SIGNER='9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2'
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw): return None
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
def open_url(url):
    return opener.open(urllib.request.Request(url,headers={'User-Agent':'TSUGI-owned-qa-distribution','Accept':'application/vnd.github+json' if url==RELEASE else '*/*'}),timeout=45)
def exact(url,limit):
    with open_url(url) as r:
        if r.status!=200 or r.geturl()!=url: raise ValueError('unexpected distribution response')
        data=r.read(limit+1)
    if not data or len(data)>limit: raise ValueError('distribution response size')
    return data
def check(data,size,sha):
    if len(data)!=size or hashlib.sha256(data).hexdigest()!=sha: raise ValueError('immutable distribution pin mismatch')
index=exact(INDEX,1891428);check(index,1891428,'12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c')
index_doc=json.loads(index)
assert index_doc['signingKey']==SIGNER
row,=[x for x in index_doc['extensionList']['extensions'] if x['packageName']=='eu.kanade.tachiyomi.extension.en.baetoon']
assert row['versionCode']=='106001' and row['versionName']=='1.6.1' and row['resources']['jarUrl']==JAR and {s['id'] for s in row['sources']}=={'6907136690809864188'}
release=exact(RELEASE,8*1024*1024);doc=json.loads(release)
assert doc['id']==500657898 and doc['tag_name']=='19bb42f-0' and not doc['draft'] and not doc['prerelease']
a,=[a for a in doc['assets'] if a['name']==NAME or a['browser_download_url']==JAR]
assert a['id']==957632456 and a['state']=='uploaded' and a['name']==NAME and a['browser_download_url']==JAR and a['size']==205914 and a['digest']=='sha256:'+SHA
try:
    with open_url(JAR) as r:
        if r.status!=200 or r.geturl()!=JAR: raise ValueError('unexpected JAR response')
        jar=r.read(205915)
except urllib.error.HTTPError as e:
    if e.code not in (302,303,307,308): raise RuntimeError('JAR distribution unavailable') from None
    dest=e.headers.get('Location','');e.close();u=urllib.parse.urlsplit(dest)
    if u.scheme!='https' or u.netloc!='release-assets.githubusercontent.com' or u.fragment or not re.fullmatch(r'/github-production-release-asset/740717768/[0-9a-f-]{36}',u.path): raise ValueError('unapproved signed GitHub asset redirect')
    q=urllib.parse.parse_qs(u.query,strict_parsing=True)
    if any(len(values)!=1 for values in q.values()) or not all(k in q for k in ('sig','jwt','rscd')) or NAME not in q['rscd'][0]: raise ValueError('unapproved signed asset query')
    try: jar=exact(dest,205914)
    except Exception: raise RuntimeError('signed asset retrieval failed') from None
check(jar,205914,SHA)
for name,data in [('index.json',index),('release.json',release),('publisher.jar',jar)]:
    with (ROOT/name).open('xb') as f:f.write(data)
print('EXACT_OFFICIAL_BAETOON_CODE_DISTRIBUTION_STAGED')

"""Passive only: exact public metadata + official Publisher JAR, never on a Java classpath."""
import hashlib, json, os, pathlib, re, subprocess, tempfile, urllib.error, urllib.parse, urllib.request
INDEX_SHA="12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c"
INDEX="https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.json"
INDEX_PROVENANCE="https://raw.githubusercontent.com/keiyoushi/extensions/465892bb658c5a71df7fdef21832d8439ecf9e12/index.pb"
CASES={"webnex":{"name":"Webnex","id":"319678837350572744","host":"https://webnex.cc","version":"1.6.15","code":106015,"entries":176,"classes":166,"payloads":173,"size":224384,"sha":"058fcf325badd126e97beb147b34c3567f7862458acb72d76b37b4f78d381bd2","tag":"19bb42f-1"},"weebcentral":{"name":"Weeb Central","id":"2131019126180322627","host":"https://weebcentral.com","version":"1.6.30","code":106030,"entries":132,"classes":122,"payloads":129,"size":180802,"sha":"8a1df26de781dc53814d4fef85697c513eb468d66f2a09d1238892f4c46c66eb","tag":"19bb42f-1"}}
CASE=os.environ["TSUGI_PUBLISHER_CASE"]
c=CASES[CASE]
JAR_SHA=c["sha"]
NAME=f"tachiyomi-en.{CASE}-v{c['version']}.jar"
JAR=f"https://github.com/keiyoushi/extensions/releases/download/{c['tag']}/"+NAME
CERT="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"
PKG="eu.kanade.tachiyomi.extension.en."+CASE
IDS={c["id"]}
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
def opener():return urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
def get(url):
    # No credentials, proxy, cookies, or automatic redirects.
    return opener().open(urllib.request.Request(url,headers={"Accept":"application/octet-stream","Connection":"close","User-Agent":"TSUGI private passive admission"}),timeout=45)
def bounded(response,n,sha):
    assert response.status==200
    data=response.read(n+1);assert len(data)==n and hashlib.sha256(data).hexdigest()==sha
    return data
try:
    with get(INDEX) as response:index=bounded(response,1891428,INDEX_SHA)
    try:response=get(JAR)
    except urllib.error.HTTPError as error:
        if error.code!=302:raise RuntimeError("Unexpected official JAR status") from None
        locations=error.headers.get_all("Location") or [];error.close()
        assert len(locations)==1 and len(locations[0])<=16384 and locations[0].isascii()
        u=urllib.parse.urlsplit(locations[0])
        assert u.scheme=="https" and u.netloc=="release-assets.githubusercontent.com" and not u.fragment
        assert re.fullmatch(r"/github-production-release-asset/740717768/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",u.path)
        pairs=urllib.parse.parse_qsl(u.query,keep_blank_values=True,strict_parsing=True)
        query=dict(pairs)
        assert len(query)==len(pairs) and all(v and not any(ord(c)<32 or ord(c)==127 for c in v) for v in query.values())
        assert query["rscd"]==query["response-content-disposition"]=="attachment; filename="+NAME
        assert query.get("sig") and query.get("jwt")
        # Fresh agent. Signed URL never logged or saved.
        response=get(locations[0])
    with response:jar=bounded(response,c['size'],JAR_SHA)
except Exception:
    raise RuntimeError("Exact pinned public metadata/JAR transfer failed; no alternate URL used") from None
def unique(pairs):
    out={}
    for k,v in pairs:
        assert k not in out
        out[k]=v
    return out
store=json.loads(index,object_pairs_hook=unique)
assert store["signingKey"]==CERT
rows=[x for x in store["extensionList"]["extensions"] if x["packageName"]==PKG]
assert len(rows)==1
p=rows[0];assert p["resources"]["jarUrl"]==JAR and p["extensionLib"]=="1.6" and p["versionCode"]==str(c["code"]) and p["versionName"]==c["version"]
assert p["contentWarning"] in ("MIXED","CONTENT_WARNING_MIXED")
assert len(p["sources"])==1 and {s["id"] for s in p["sources"]}==IDS
assert p["sources"][0]["name"]==c["name"] and p["sources"][0]["language"]=="en" and p["sources"][0]["homeUrl"]==c["host"]
# Metadata projection only; names/language/home not a network permission.
projection={"index":INDEX_PROVENANCE,"signing_key":CERT,"packages":{PKG:{"version":p["versionName"],"code":p["versionCode"],"library":p["extensionLib"],
    "jar_url":JAR,"sources":[{"id":s["id"],"name":s["name"],"language":s["language"],"home":s["homeUrl"]} for s in p["sources"]]}}}
root=pathlib.Path(tempfile.mkdtemp(prefix="tsugi-publisher-passive-",dir=os.environ["RUNNER_TEMP"])).resolve()
(root/"publisher.jar").write_bytes(jar)
(root/"catalogue.json").write_text(json.dumps(projection),encoding="utf-8")
verifier=root/"verifier";verifier.mkdir()
here=pathlib.Path(__file__).parent.resolve()
jdk=pathlib.Path(os.environ["JAVA_HOME"]).resolve()/"bin"
suffix=".exe" if os.name=="nt" else ""
# Compile ONLY authored verifier source; no publisher JAR in compiler/classpath.
subprocess.run([str(jdk/("javac"+suffix)),"--release","21","-d",str(verifier),str(here/"VerifyJar.java"),str(here/"VerifyPublisher.java")],check=True,timeout=60)
with open(os.environ["GITHUB_ENV"],"a",encoding="utf-8") as f:
    f.write(f"TSUGI_PUBLISHER_PASSIVE_ROOT={root}\nTSUGI_REGISTRY_JAVA={jdk/('java'+suffix)}\n")
print("Exact official public Publisher metadata and signed archive fetched as data only.")
print("Expected source IDs from metadata:",",".join(sorted(IDS)))

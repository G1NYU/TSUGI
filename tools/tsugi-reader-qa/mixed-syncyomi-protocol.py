import gzip, json, secrets, struct, time, urllib.request, urllib.error, http.cookiejar, sys, os, hashlib
BASE="http://127.0.0.1:8282/api"
opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def call(path,method="GET",body=None,headers=None,expect=200):
    if isinstance(body,dict):
        body=json.dumps(body).encode()
        headers={"Content-Type":"application/json",**(headers or {})}
    q=urllib.request.Request(BASE+path,method=method,data=body,headers=headers or {})
    try: r=opener.open(q, timeout=15)
    except urllib.error.HTTPError as ex: r=ex
    with r:
        raw=r.read()
        if r.headers.get("Content-Encoding")=="gzip": raw=gzip.decompress(raw)
        assert r.status==expect, (path,method,r.status,expect,raw[:200])
        return r.headers,raw
for i in range(60):
    try:
        call("/healthz/readiness")
        break
    except (OSError,AssertionError): time.sleep(1)
else: raise RuntimeError("actual server did not start")
password=secrets.token_urlsafe(24)
call("/auth/onboard", expect=204)
call("/auth/onboard","POST",{"username":"fixture","password":password},expect=204)
call("/auth/login","POST",{"username":"fixture","password":password},expect=204)
_,keybytes=call("/keys/","POST",{"name":"synthetic-qa","scopes":["sync"],"created_at":"2026-01-01T00:00:00Z"},expect=201)
key=json.loads(keybytes)["key"]
assert key
def auth(device,**more): return {"X-API-Token":key,"X-Device-ID":device,"Content-Type":"application/octet-stream",**more}
# Independent exact protobuf wire codec, never convert a 64-bit identifier to a float.
def v(n):
    n=n & ((1<<64)-1)
    out=bytearray()
    while n>127: out.append((n&127)|128); n>>=7
    out.append(n)
    return bytes(out)
def intf(n,x): return v(n<<3)+v(x)
def strf(n,x):
    if isinstance(x,str): x=x.encode()
    return v(n<<3|2)+v(len(x))+x
def floatf(n,x): return v(n<<3|5)+struct.pack("<f",x)
def fields(b):
    def take(i):
        n=s=0
        while True:
            x=b[i];i+=1;n|=(x&127)<<s
            if x<128:return n,i
            s+=7
            assert s<70
    i=0; fs=[]
    while i<len(b):
        tag,i=take(i); n,w=tag>>3,tag&7
        if w==0: x,i=take(i)
        elif w==2:
            l,i=take(i);x=b[i:i+l];i+=l
        elif w==5:x=b[i:i+4];i+=4
        elif w==1:x=b[i:i+8];i+=8
        else: raise AssertionError((n,w))
        assert i<=len(b)
        fs.append((n,w,x))
    return fs
def vals(b,n): return [x for f,w,x in fields(b) if f==n]
def one(b,n,default=None):
    a=vals(b,n);assert len(a)<=1
    return a[0] if a else default
SOURCES=[9007199254740995,9007199254740996]
TITLE="/qa/series"
CHAPS=["/qa/series/chapter-1/alpha","/qa/series/chapter-1/beta"]
NOW=int(time.time())
def chapter(i,page=0,bookmark=0,version=1,mod=NOW,extra=True):
    return strf(1,CHAPS[i])+strf(2,"Chapter 1")+ (strf(3,["Alpha","Beta"][i]) if extra else b"")+intf(4,0)+intf(5,bookmark)+intf(6,page)+intf(7,0)+intf(8,0)+floatf(9,1.0)+intf(10,i)+intf(11,mod)+intf(12,version)+(strf(13,'{"qa":"chapter-local-sentinel"}') if extra else b"")
def manga(source,versions=(1,1),pages=(0,0),bookmarks=(0,1),extra=True,mod=NOW):
    # Complete baseline required default values as authored by stock client; no external media.
    b=intf(1,source)+strf(2,TITLE)+strf(3,"QA original series")+intf(8,0)+intf(13,0)+intf(14,0)+intf(100,1)
    for i in range(2): b+=strf(16,chapter(i,pages[i],bookmarks[i],versions[i],mod,extra))
    if extra: b+=intf(17,1)+strf(110,"manga-local-sentinel")
    b+=intf(106,mod)+intf(109,max(versions))+strf(104,strf(1,CHAPS[0])+intf(2,mod*1000)+intf(3,1000))
    return b
def envelope(rows, category=False):
    return b"".join(strf(1,r) for r in rows)+(strf(2,strf(1,"QA collection")+intf(2,1)+intf(3,1)) if category else b"")
def rows(raw):
    return {one(m,1): m for m in vals(raw,1)}
def chaprows(m): return {one(c,1).decode():c for c in vals(m,16)}
h,_=call("/sync/content",headers=auth("legacy"),expect=404)
seed=envelope([manga(SOURCES[0],pages=(2,0)),manga(SOURCES[1],pages=(0,1))],True)
h,_=call("/sync/content","PUT",seed,auth("legacy"));e=h["ETag"]; assert e.startswith("uuid="),e
h,raw=call("/sync/content",headers=auth("legacy"));assert raw==seed and h["ETag"]==e
call("/sync/content",headers=auth("legacy",**{"If-None-Match":e}),expect=304)
print("Actual server legacy exact byte echo + conditional GET 304 passed; two i64 identities")
_,caps=call("/sync/v2/capabilities",headers=auth("modern")); caps=json.loads(caps);assert caps["version"]==2 and {"known-fields","keeps-unstated-lists"}<=set(caps["features"])
known="manga=1-3,8,13,14,100,106,109;chapter=1,2,4-12;history=1,2"
u=envelope([manga(SOURCES[0],versions=(2,1),pages=(3,0),extra=False,mod=NOW+1)])
h,_=call("/sync/v2/merge","POST",u,auth("modern",**{"X-Sync-Full":"true","X-Sync-Cursor":"0","X-Sync-Known-Fields":known}));cursor=h["X-Sync-Cursor"];assert cursor
h,raw=call("/sync/content",headers=auth("legacy")); assert h["ETag"].startswith("seq="); current=h["ETag"]; rr=rows(raw);assert set(rr)==set(SOURCES)
a=chaprows(rr[SOURCES[0]]);b=chaprows(rr[SOURCES[1]])
assert set(a)==set(CHAPS) and set(b)==set(CHAPS)
assert (one(a[CHAPS[0]],6),one(a[CHAPS[1]],5),one(b[CHAPS[1]],6))==(3,1,1)
assert one(rr[SOURCES[0]],110)==b"manga-local-sentinel" and one(a[CHAPS[0]],13)==b'{"qa":"chapter-local-sentinel"}'
assert one(a[CHAPS[0]],3)==b"Alpha" and one(a[CHAPS[1]],3)==b"Beta"
assert vals(rr[SOURCES[0]],17), "category association lost"
call("/sync/content","PUT",seed,auth("legacy",**{"If-Match":e}),expect=412)
h,raw2=call("/sync/content",headers=auth("legacy"));assert raw2==raw and h["ETag"]==current
print("Actual mixed v2 -> legacy seq render exact IDs, same-number distinct URLs, page/bookmark/scanlator/category/unknown fields retained; stale v1 PUT 412")
# Valid no-op delta semantics.
h,delta=call("/sync/v2/merge","POST",b"",auth("modern",**{"X-Sync-Cursor":h.get("X-Sync-Cursor",cursor),"X-Sync-Known-Fields":known}))
# Snapshot is authoritative for unchanged semantic state regardless of cursor advances.
_,still=call("/sync/v2/snapshot",headers=auth("modern")); assert set(rows(still))==set(SOURCES)
print("No-op v2 merge",h.get("X-Sync-Changed"),h.get("X-Sync-Cursor"))
# Explicit legacy update after rebuilt payload, using current ETag: keep all bytes by re-encoding only exact chapter/manga changes.
def rewrite(b, changes):
    out=b""
    for n,w,x in fields(b):
        if n in changes:
            fn=changes[n];x=fn(x)
        if w==0:out+=intf(n,x)
        elif w==2:out+=strf(n,x)
        elif w==5:out+=v(n<<3|5)+x
        elif w==1:out+=v(n<<3|1)+x
    return out
def update_m(m):
    if one(m,1)!=SOURCES[1]:return m
    def update_c(c):
        return rewrite(c,{6:lambda _:2,11:lambda _:NOW+2,12:lambda _:3}) if one(c,1)==CHAPS[1].encode() else c
    return rewrite(m,{16:update_c,106:lambda _:NOW+2,109:lambda _:3})
h,latest=call("/sync/content",headers=auth("legacy"))
call("/sync/content","PUT",rewrite(latest,{1:update_m}),auth("legacy",**{"If-Match":h["ETag"]}))
_,out=call("/sync/v2/snapshot",headers=auth("modern"));r=rows(out)
assert one(chaprows(r[SOURCES[1]])[CHAPS[1]],6)==2 and one(chaprows(r[SOURCES[0]])[CHAPS[0]],6)==3
print("Actual legacy -> v2 snapshot exact reciprocal page change passed")
# Prove current omitted known-fields behavior is destructive for unmodelled fields, separate isolated library.
_,kb=call("/keys/","POST",{"name":"negative-no-known-fields","scopes":["sync"],"created_at":"2026-01-01T00:00:00Z"},expect=201);key=json.loads(kb)["key"]
call("/sync/content","PUT",seed,auth("legacy"))
call("/sync/v2/merge","POST",u,auth("modern",**{"X-Sync-Full":"true","X-Sync-Cursor":"0"}))
_,negative=call("/sync/content",headers=auth("legacy")); neg=rows(negative)[SOURCES[0]]
assert one(neg,110) is None, "expected omitted header to erase unknown manga field"
print("Negative witness: OMITTING known-fields erased authored manga note; not safe for hybrid writes")
print("ACTUAL SYNCYOMI SERVER; SYNTHETIC PROTOCOL CLIENTS ONLY")

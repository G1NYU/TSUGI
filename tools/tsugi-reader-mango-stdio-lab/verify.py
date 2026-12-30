"""Real adapted Mango direct stdio acceptance using synthetic signed fixture only."""
import hashlib, json, os, pathlib, queue, struct, subprocess, threading, time
root=pathlib.Path(os.environ["TSUGI_MANGO_PIPE_BUNDLE"]).resolve()
manifest=(root/"manifest.json").read_bytes()
assert hashlib.sha256(manifest).hexdigest()==os.environ["TSUGI_MANGO_PIPE_MANIFEST_SHA256"]
m=json.loads(manifest)
assert m["revision"]=="bf76f3514c1385195b56f04f364afd60b74418f1"
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
for f in m["files"]:
    p=root/f["path"]
    assert p.resolve().is_relative_to(root) and p.is_file() and p.stat().st_size==f["bytes"] and sha(p)==f["sha256"]
assert {x["path"] for x in m["files"]}=={p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and p.name!="manifest.json"}
assert not (root/"host/mango-host.jar").exists()
assert {p.name for p in (root/"host").glob("*.jar")}=={"runtime.jar","bcprov.jar","tsugi-mango-pipe.jar"}
fixture=root/"fixture.jar"
source=922337203685477000
peer=-source
base=pathlib.Path(os.environ["RUNNER_TEMP"])/"tsugi-mango-pipe-runs";base.mkdir()
index=0
def spawn(digest=None,root_mode="valid"):
    global index
    index+=1
    d=base/str(index);d.mkdir()
    temp=d/"temp";temp.mkdir()
    for sub in ["data","Local","Roaming"]:(d/sub).mkdir()
    env={k:os.environ[k] for k in ["SystemRoot","WINDIR","SystemDrive","COMSPEC"] if k in os.environ}
    env.update({"MANGO_HOST_DATA":str(d/"data"),"TEMP":str(temp),"TMP":str(temp),"HOME":str(d),"USERPROFILE":str(d),"LOCALAPPDATA":str(d/"Local"),"APPDATA":str(d/"Roaming"),"PATH":str(root/"jre/bin")})
    if root_mode=="missing":env.pop("MANGO_HOST_DATA")
    elif root_mode=="relative":env["MANGO_HOST_DATA"]="data"
    elif root_mode=="absent":env["MANGO_HOST_DATA"]=str(d/"absent")
    else:assert root_mode=="valid"
    cp=os.pathsep.join(str(root/"host"/n) for n in ["tsugi-mango-pipe.jar","runtime.jar","bcprov.jar"])
    return subprocess.Popen([str(root/"jre/bin/java.exe"),"-XX:+UseSerialGC","-Xmx256m","-Xss512k","-XX:TieredStopAtLevel=1",
        "-Djava.awt.headless=true",f"-Djava.io.tmpdir={temp}",f"-Duser.home={d}","-cp",cp,"mango.host.MainKt","tsugi-fixture-pipe",str(fixture),digest or sha(fixture)],
        cwd=d,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0)
def exact(stream,n):
    b=b""
    while len(b)<n:
        part=stream.read(n-len(b))
        if not part:raise EOFError("unexpected host EOF")
        b+=part
    return b
def raw_frame(seq,op,id,body=b"",version=2):
    return struct.pack(">IBBqq",18+len(body),version,op,seq,id)+body
def request(p,seq,op,id,body=None,expect=1):
    b=b"" if body is None else body if isinstance(body,bytes) else json.dumps(body,separators=(",",":"),ensure_ascii=False).encode()
    q=queue.Queue(1)
    def exchange():
        try:
            frame=raw_frame(seq,op,id,b)
            view=memoryview(frame)
            while view:
                count=p.stdin.write(view);assert count and count>0;view=view[count:]
            p.stdin.flush()
            n=struct.unpack(">I",exact(p.stdout,4))[0]
            assert 19<n<=19+(64<<20)
            data=exact(p.stdout,19)
            assert struct.unpack(">BBqqB",data)==(2,op,seq,id,expect),data
            limit=(64<<20) if expect==2 else (2<<20)
            assert n-19<=limit
            q.put((True,exact(p.stdout,n-19)))
        except BaseException as e:q.put((False,e))
    thread=threading.Thread(target=exchange,daemon=True);thread.start()
    try:ok,value=q.get(timeout=20)
    except queue.Empty:
        p.kill();p.wait(timeout=5);thread.join(2)
        raise AssertionError("bounded host request timeout")
    thread.join(2);assert not thread.is_alive()
    if not ok:
        try:p.wait(timeout=2)
        except subprocess.TimeoutExpired:pass
        if p.poll() is not None:print("HOST_EXIT",p.returncode,p.stderr.read(4096).decode(errors="replace"),flush=True)
        raise value
    return value if expect==2 else json.loads(value)
def finish(p,expected):
    if not p.stdin.closed:p.stdin.close()
    try:p.wait(timeout=10)
    except subprocess.TimeoutExpired:p.kill();p.wait(timeout=5);raise
    stderr=p.stderr.read(4096)
    assert p.returncode==expected,(p.returncode,stderr.decode(errors="replace"))
    assert p.stdout.read(1)==b"","wire pollution after EOF"
    if expected==0:assert stderr==b"",stderr
def assert_no_sockets(p):
    rows=subprocess.check_output(["netstat","-ano"],text=True,timeout=10).splitlines()
    own=[l.strip() for l in rows if l.split() and l.split()[-1]==str(p.pid)]
    assert not own,("unexpected TCP/UDP socket",own)
p=spawn()
started=time.monotonic()
try:
    inv=request(p,1,1,0)
    print("MANGO_PIPE_COLD_MS=",round((time.monotonic()-started)*1000),flush=True)
    assert {s["id"] for s in inv["sources"]}=={str(source),str(peer)} and inv["capabilities"]==["cover-by-manga"]
    assert_no_sockets(p)
    first=request(p,2,2,source,{"mode":"popular","page":1})
    assert first["hasNextPage"] is True and first["mangas"][0]["url"]=="/fixture/title"
    second=request(p,3,2,source,{"mode":"search","page":2,"query":"synthetic"})
    assert second["hasNextPage"] is False and second["mangas"][0]["url"]=="/fixture/title2"
    filters=request(p,4,7,source)
    assert filters["filters"][0]["values"]==["All","Second"]
    filtered=request(p,5,2,source,{"mode":"search","page":1,"query":"synthetic","filters":[{"position":0,"state":1}]})
    assert filtered["mangas"][0]["url"]=="/fixture/title2"
    assert request(p,6,2,peer,{"mode":"latest","page":1})["mangas"][0]["title"]=="TSUGI Synthetic Other Title"
    prefs=request(p,7,8,source)["preferences"]
    assert prefs[0]["key"]=="fixture_switch" and prefs[1]["key"]=="fixture_layout"
    changed=request(p,8,9,source,{"position":0,"key":"fixture_switch","value":True})["preferences"]
    assert changed[0]["value"] is True
    peerprefs=request(p,9,8,peer)["preferences"]
    assert peerprefs[0].get("value",peerprefs[0].get("checked")) is False
    detail=request(p,10,3,source,{"manga":first["mangas"][0],"chapters":[],"fetchDetails":True,"fetchChapters":True})
    assert detail["manga"]["url"]=="/fixture/title" and detail["chapters"][0]["url"]=="/fixture/chapter"
    chapter=detail["chapters"][0]
    assert chapter["name"]=="Chapter 1" and chapter["dateUpload"]==1735689600000 and chapter["scanlator"]=="TSUGI Lab"
    pages=request(p,11,4,source,{"chapter":chapter})["pages"]
    assert [x["index"] for x in pages]==[0,1,2]
    want=["7bebd58c6841585d1471814b6a87ab0ce339ff24c8ef143f110e5a422e41b106","821681a67aa35c2ac705600e3ec055e35f619d138742e1194fc862a2e40635ac","d9b4b1c8f20d7d953f177c0af6ab5b47b335b097045faef06a33da88fe1a1ccf"]
    for i,pg in enumerate(pages):
        assert pg["url"]==f"/fixture/page{i}"
        b=request(p,12+i,5,source,{"page":pg},2)
        assert len(b)==75 and hashlib.sha256(b).hexdigest()==want[i]
        assert b[:8]==bytes.fromhex("89504e470d0a1a0a")
        assert struct.unpack(">II",b[16:24])==(8,12)
    detail2=request(p,15,3,source,{"manga":second["mangas"][0],"chapters":[],"fetchDetails":True,"fetchChapters":True})
    assert detail2["chapters"][0]["url"]=="/fixture/chapter2" and detail2["chapters"][0]["dateUpload"]==1735776000000
    err=request(p,16,5,source,{"cover":"https://fixture.invalid/rejected"},3)
    assert err=={"error":"source-request-failed"}
    assert request(p,17,7,source,b"{bad",3)=={"error":"source-request-failed"}
    assert request(p,18,1,0)==inv
    assert first["mangas"][0]["thumbnailUrl"]=="https://fixture.invalid/cover.png"
    cover=request(p,19,10,source,{"manga":first["mangas"][0]},2)
    assert len(cover)==78 and hashlib.sha256(cover).hexdigest()=="082ae84ec9e752be9da1ad433060f0d65bb348fd4bc87aec58a04910d13165c1"
    assert cover[:8]==bytes.fromhex("89504e470d0a1a0a") and struct.unpack(">II",cover[16:24])==(12,18)
    assert request(p,20,10,peer,{"manga":first["mangas"][0]},3)=={"error":"source-request-failed"}
    badCover=dict(first["mangas"][0],thumbnailUrl="https://fixture.invalid/other.png")
    assert request(p,21,10,source,{"manga":badCover},3)=={"error":"source-request-failed"}
    assert request(p,22,10,source,{"cover":"https://fixture.invalid/cover.png"},3)=={"error":"source-request-failed"}
    print("MANGO_PIPE_EXACT_BOUND_COVER_OK",flush=True)
    assert_no_sockets(p)
    finish(p,0)
    print("MANGO_PIPE_ACTUAL_SIGNED_FIXTURE_OK 3 exact PNGs, filters, scoped settings, metadata, EOF, no sockets",flush=True)
finally:
    if p.poll() is None:p.kill();p.wait(timeout=5)
for label,frame in [
    ("oversized",struct.pack(">I",65537)),
    ("wrong-version",raw_frame(1,1,0,version=1)),
    ("wrong-source",raw_frame(1,7,42)),
    ("unknown-op",raw_frame(1,6,source)),
    ("truncated",struct.pack(">I",18)+bytes([2]))]:
    p=spawn()
    try:
        p.stdin.write(frame);p.stdin.flush()
        finish(p,2)
        print("MANGO_PIPE_REFUSED_"+label,flush=True)
    finally:
        if p.poll() is None:p.kill();p.wait(timeout=5)
p=spawn("0"*64)
try:finish(p,2)
finally:
    if p.poll() is None:p.kill();p.wait(timeout=5)
print("MANGO_PIPE_REFUSED_FIXTURE_DIGEST",flush=True)
for mode in ["missing","relative","absent"]:
    p=spawn(root_mode=mode)
    try:finish(p,2)
    finally:
        if p.poll() is None:p.kill();p.wait(timeout=5)
    print("MANGO_PIPE_REFUSED_ROOT_"+mode,flush=True)
print("MANGO_PIPE_PATCHED_ROOT_ORIGIN_AND_ABI_OK",flush=True)

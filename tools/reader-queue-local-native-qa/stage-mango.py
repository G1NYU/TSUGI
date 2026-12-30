"""Extract only the immutable accepted synthetic Mango fixture artifact."""
import hashlib, json, os, pathlib, re, stat, zipfile
archive=pathlib.Path(os.environ["TSUGI_MANGO_CONTAINED_ARCHIVE"])
assert archive.stat().st_size==170735710
with archive.open("rb") as f:assert hashlib.file_digest(f,"sha256").hexdigest()=="e17e2602b8a0728902006155fd9b7e82b1a45e0412ade5cb0deff44e11f4757b"
target=pathlib.Path(__file__).parent/"java-assets";target.mkdir()
with zipfile.ZipFile(archive) as z:
    seen=set();total=0
    for i in z.infolist():
        name=i.filename.rstrip("/")
        assert re.fullmatch(r"[A-Za-z0-9._+/-]+",name) and all(x not in ("",".","..") for x in name.split("/")) and name.casefold() not in seen
        seen.add(name.casefold())
        assert name.split("/")[0] in ("jre","host","licenses","fixture.jar","manifest.json")
        assert stat.S_IFMT(i.external_attr>>16) not in (stat.S_IFLNK,stat.S_IFCHR,stat.S_IFBLK,stat.S_IFIFO)
        total+=i.file_size
        assert total<=512*1024*1024 and i.file_size<=256*1024*1024
        p=target/name;assert p.resolve().is_relative_to(target.resolve())
        if i.is_dir():p.mkdir(parents=True,exist_ok=True)
        else:
            p.parent.mkdir(parents=True,exist_ok=True)
            with z.open(i) as src,p.open("xb") as dst:
                while data:=src.read(1024*1024):dst.write(data)
            assert p.stat().st_size==i.file_size
manifest=target/"manifest.json"
assert hashlib.sha256(manifest.read_bytes()).hexdigest()=="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6"
m=json.loads(manifest.read_bytes());assert m["revision"]=="bf76f3514c1385195b56f04f364afd60b74418f1" and len(m["files"])==256
actual={p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file()}
assert actual=={"manifest.json"}|{f["path"] for f in m["files"]}
for f in m["files"]:
    p=target/f["path"]
    with p.open("rb") as stream:assert p.stat().st_size==f["bytes"] and hashlib.file_digest(stream,"sha256").hexdigest()==f["sha256"]
assert {p.name for p in (target/"host").iterdir()}=={"tsugi-mango-pipe.jar","runtime.jar","bcprov.jar"}
print("Exact accepted synthetic artifact archive and 256 files independently verified")

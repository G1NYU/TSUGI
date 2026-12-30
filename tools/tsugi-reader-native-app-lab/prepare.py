"""Exact disposable native Reader build inputs. No application installer/release."""
import hashlib,json,os,pathlib,re,stat,zipfile
tmp=pathlib.Path(os.environ["RUNNER_TEMP"])
def extract(archive,target,size,sha,limit):
    archive=pathlib.Path(archive)
    with archive.open("rb") as f:assert archive.stat().st_size==size and hashlib.file_digest(f,"sha256").hexdigest()==sha
    target.mkdir()
    with zipfile.ZipFile(archive) as z:
        seen=set();total=0
        for i in z.infolist():
            name=i.filename.rstrip("/")
            parts=name.split("/")
            assert name and all(x not in ("",".","..") and ":" not in x and "\\" not in x and "\x00" not in x for x in parts) and name.casefold() not in seen
            seen.add(name.casefold())
            assert stat.S_IFMT(i.external_attr>>16) not in (stat.S_IFLNK,stat.S_IFCHR,stat.S_IFBLK,stat.S_IFIFO)
            total+=i.file_size
            assert total<=limit and i.file_size<=256*1024*1024
            p=target/name;assert p.resolve().is_relative_to(target.resolve())
            if i.is_dir():p.mkdir(parents=True,exist_ok=True)
            else:
                p.parent.mkdir(parents=True,exist_ok=True)
                with z.open(i) as src,p.open("xb") as dst:
                    while data:=src.read(1024*1024):dst.write(data)
                assert p.stat().st_size==i.file_size
bundle=tmp/"native-reader-owned-bundle"
extract(os.environ["TSUGI_NATIVE_READER_BUNDLE_ARCHIVE"],bundle,201044893,"97adda3d0d41e0eadc48e462741558ecef6c0e2a5901ea3a53584be5bd2a6596",512*1024*1024)
manifest=bundle/"manifest.json"
assert hashlib.sha256(manifest.read_bytes()).hexdigest()=="6707953afe256cfd2ca4bd44f8995a5e50c5c95f664e6ed3ae1891f52d3f0a9a"
m=json.loads(manifest.read_bytes());assert m["revision"]=="bf76f3514c1385195b56f04f364afd60b74418f1" and len(m["files"])==256
actual={p.relative_to(bundle).as_posix() for p in bundle.rglob("*") if p.is_file()}
assert actual=={"manifest.json"}|{f["path"] for f in m["files"]}
for f in m["files"]:
    p=bundle/f["path"]
    with p.open("rb") as stream:assert p.stat().st_size==f["bytes"] and hashlib.file_digest(stream,"sha256").hexdigest()==f["sha256"]
assert {p.name for p in (bundle/"host").iterdir()}=={"tsugi-mango-pipe.jar","runtime.jar","bcprov.jar"}
web=tmp/"native-reader-exact-web"
extract(os.environ["TSUGI_NATIVE_READER_WEB_ARCHIVE"],web,35308310,"b08eb738b34ea4ec10d042042e943dc6532c3f6788724aeca821d9d4bb5cce15",512*1024*1024)
assert (web/"index.html").is_file()
profile=tmp/"TSUGI-native-reader-fixture-core"
profile.mkdir()
(profile/".tsugi-native-reader-fixture").write_bytes(b"TSUGI NATIVE READER FIXTURE 1\n")
with open(os.environ["GITHUB_ENV"],"a",encoding="utf-8") as env:
    env.write(f"TSUGI_NATIVE_READER_FIXTURE_BUNDLE={bundle}\nTSUGI_NATIVE_READER_FIXTURE_PROFILE={profile}\nTSUGI_NATIVE_READER_EXACT_WEB={web}\n")
print("Exact accepted authored 256-file V2 cover bundle and original validated unchanged renderer independently verified")

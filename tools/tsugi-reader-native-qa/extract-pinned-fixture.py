"""Private native Reader test inputs: exact immutable ZIP, bounded safe extraction."""
import hashlib, json, pathlib, sys, stat, zipfile

archive,output,expected_size,expected_sha=sys.argv[1:]
archive=pathlib.Path(archive); output=pathlib.Path(output)
with archive.open("rb") as f: assert archive.stat().st_size==int(expected_size) and hashlib.file_digest(f,"sha256").hexdigest()==expected_sha
output.mkdir()
with zipfile.ZipFile(archive) as z:
    seen=set();total=0
    for i in z.infolist():
        name=i.filename.rstrip("/")
        parts=name.split("/")
        assert name and all(x not in ("",".","..") and ":" not in x and "\\" not in x and "\x00" not in x and not x.endswith((" ",".")) for x in parts) and name.casefold() not in seen
        seen.add(name.casefold())
        assert stat.S_IFMT(i.external_attr>>16) not in (stat.S_IFLNK,stat.S_IFCHR,stat.S_IFBLK,stat.S_IFIFO)
        total+=i.file_size
        assert total<=1024*1024*1024 and i.file_size<=512*1024*1024
        p=output/name;assert p.resolve().is_relative_to(output.resolve())
        if i.is_dir():p.mkdir(parents=True,exist_ok=True)
        else:
            p.parent.mkdir(parents=True,exist_ok=True)
            with z.open(i) as src,p.open("xb") as dst:
                while data:=src.read(1024*1024):dst.write(data)
            assert p.stat().st_size==i.file_size
print("Verified exact ZIP length, SHA-256, CRC and bounded ordinary file inventory")

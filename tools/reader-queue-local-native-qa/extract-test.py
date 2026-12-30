"""Exact companion native test artifact only; fixture executable is never a release."""
import hashlib,json,os,pathlib,re,stat,zipfile
archive=pathlib.Path(os.environ["TSUGI_QUEUE_TEST_ARCHIVE"])
want_size=int(os.environ["TSUGI_QUEUE_TEST_OUTER_BYTES"])
want_outer=os.environ["TSUGI_QUEUE_TEST_OUTER_SHA256"]
want_exe=os.environ["TSUGI_QUEUE_TEST_EXE_SHA256"]
want_source=os.environ["TSUGI_QUEUE_TEST_SOURCE"]
fixture_sha="53059cc6ab249d61b77b2bf861b640f92610f571307e4006ccbff15003078ee6"
assert all(re.fullmatch(r"[a-f0-9]{64}",v) for v in (want_outer,want_exe)) and re.fullmatch(r"[a-f0-9]{40}",want_source)
with archive.open("rb") as f:assert archive.stat().st_size==want_size and hashlib.file_digest(f,"sha256").hexdigest()==want_outer
with zipfile.ZipFile(archive) as z:
    names={"native-reader-actor-tests.exe","TEST-RECEIPT.json"}
    rows=z.infolist()
    assert len(rows)==2 and {r.filename for r in rows}==names
    assert all(not r.is_dir() and stat.S_IFMT(r.external_attr>>16) not in (stat.S_IFLNK,stat.S_IFCHR,stat.S_IFBLK,stat.S_IFIFO) for r in rows)
    receipt_row=z.getinfo("TEST-RECEIPT.json")
    assert receipt_row.file_size<=4096
    receipt=json.loads(z.read(receipt_row).decode("utf-8-sig"))
    assert set(receipt)=={"commit","sha256","fixture_sha256","noncanonical_profile"}
    assert receipt["commit"]==want_source and receipt["sha256"]==want_exe and receipt["fixture_sha256"]==fixture_sha and receipt["noncanonical_profile"] is True
    exe=z.getinfo("native-reader-actor-tests.exe")
    assert 0<exe.file_size<=128*1024*1024
    path=pathlib.Path(__file__).parent/"containment.exe"
    with z.open(exe) as src,path.open("xb") as dst:
        while data:=src.read(1024*1024):dst.write(data)
    with path.open("rb") as f:assert path.stat().st_size==exe.file_size and hashlib.file_digest(f,"sha256").hexdigest()==want_exe
print("Exact companion native test executable and source receipt independently verified")

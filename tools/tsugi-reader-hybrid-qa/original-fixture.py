# Original generated PNG/CBZ only. No remote content or user files.
import os, pathlib, struct, zlib, zipfile
root=pathlib.Path(os.environ["TSUGI_READ_FIXTURE"])/"hybrid-original"
root.mkdir()
def chunk(t,data):
    return struct.pack(">I",len(data))+t+data+struct.pack(">I",zlib.crc32(t+data)&0xffffffff)
def png(rgb):
    w,h=16,24
    raw=b"".join(b"\0"+bytes(rgb)*w for _ in range(h))
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(raw))+chunk(b"IEND",b"")
for name,color in [("1.png",(18,66,120)),("2.png",(150,40,90)),("10.png",(40,145,73))]:
    (root/name).write_bytes(png(color))
with zipfile.ZipFile(root/"local.cbz","w",compression=zipfile.ZIP_STORED) as z:
    for name in ["10.png","2.png","1.png"]:z.write(root/name,name)
print("PASS three original generated PNG pages in deliberately unsorted CBZ")

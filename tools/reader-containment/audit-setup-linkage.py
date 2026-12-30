"""Conservative symbolic linkage witness before exact authored-only setup trim.
The JVM constant-pool UTF8 table includes class names, descriptors and Kotlin
metadata. References from retained dormant server components are recorded, not
misrepresented as a complete closure. No reflection or publisher GO."""
import json,re,struct,sys,zipfile,pathlib
import importlib.util
spec=importlib.util.spec_from_file_location("prune_server",pathlib.Path(__file__).with_name("prune-server.py"))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
def setup(n):
    return bool(re.fullmatch(r"suwayomi/tachidesk/server/(?:JavalinSetup|ServerSetupKt|util/(?:WebInterfaceManager(?:Kt)?|SystemTray(?:Kt)?|Browser(?:Kt)?))(?:\$[^/]+)?\.class",n))
def utf8(data):
    assert data[:4]==b"\xca\xfe\xba\xbe"
    count=struct.unpack_from(">H",data,8)[0]; off=10; i=1
    while i<count:
        tag=data[off];off+=1;i+=1
        if tag==1:
            size=struct.unpack_from(">H",data,off)[0];off+=2
            yield data[off:off+size];off+=size
        elif tag in (3,4,9,10,11,12,17,18):off+=4
        elif tag in (5,6):off+=8;i+=1
        elif tag in (7,8,16,19,20):off+=2
        elif tag==15:off+=3
        else:raise ValueError(("unknown constant tag",tag))
        assert off<=len(data)
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root/"host/runtime.jar") as z:
    names=[i.filename for i in z.infolist() if setup(i.filename)]
    assert len(names)==82,(len(names),names)
    targets=sorted({n[:-6] for n in names})
    # Match exact symbolic class references or reflection-style dotted names,
    # including descriptor suffix delimiters. Do not equate to full reachability.
    pattern=re.compile(rb"(?<![A-Za-z0-9_/$])(?:"+b"|".join(re.escape(x.encode()) for t in targets for x in (t,t.replace("/", ".")))+rb")(?![A-Za-z0-9_/$])")
    # descriptor 'L' before internal class name needs separate form.
    descriptor=re.compile(rb"L(?:"+b"|".join(re.escape(t.encode()) for t in targets)+rb")(?=[;<])")
    edges={}
    for path in [root/"host/runtime.jar",root/"host/tsugi-mango-pipe.jar",root/"fixture.jar"]:
        with zipfile.ZipFile(path) as a:
            for info in a.infolist():
                n=info.filename
                if not n.endswith(".class") or (path.name=="runtime.jar" and module.removed_class(n)):continue
                hits=set()
                for val in utf8(a.read(info)):
                    for m in pattern.finditer(val):hits.add(m.group().decode())
                    for m in descriptor.finditer(val):hits.add(m.group()[1:].decode())
                if hits:edges[path.name+":"+n]=sorted(hits)
    critical={n:v for n,v in edges.items() if not n.startswith("runtime.jar:suwayomi/tachidesk/")}
    report={"exactFamilies":names,"retainedIncoming":edges,"extensionAbiOrAuthoredIncoming":critical}
    (root.parent/"setup-linkage-witness.json").write_text(json.dumps(report,indent=2,sort_keys=True),encoding="utf-8")
    print("SETUP_LINKAGE",json.dumps(report,sort_keys=True),flush=True)
    assert not critical,"Direct retained ABI or fixture linkage into server setup"


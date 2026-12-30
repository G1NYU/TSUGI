"""Static authored bundle report; no classloading or publication."""
import collections,json,pathlib,sys,zipfile
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root/"host/runtime.jar") as z:
    names=[i.filename for i in z.infolist() if i.filename.endswith(".class")]
s="suwayomi/tachidesk/server/"
groups=collections.Counter()
for n in names:
    if n.startswith(s):
        sub=n[len(s):];groups[sub.split("/",1)[0] if "/" in sub else sub.split("$",1)[0].removesuffix(".class")]+=1
families={p:sum(n.startswith(s+p) for n in names) for p in ["JavalinSetup","ServerSetupKt","util/WebInterfaceManager","util/SystemTray","util/Browser","util/CEFManager","database/","database/migration/","settings/","ServerConfig","ApplicationDirs"]}
report={"server_class_families":dict(sorted(groups.items())),"known_candidates":families,"graphql_types":sum(n.startswith("suwayomi/tachidesk/graphql/types/") for n in names),"graphql_primitives":sum(n.startswith("suwayomi/tachidesk/graphql/server/primitives/") for n in names)}
(root.parent/"residual-server-inventory.json").write_text(json.dumps(report,indent=2,sort_keys=True),encoding="utf-8")
print("RESIDUAL_SERVER_INVENTORY",json.dumps(report,sort_keys=True))

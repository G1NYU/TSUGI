"""Install only the two exact test packages, no npm scripts or app dependencies."""
import argparse, base64, hashlib, io, json, stat, tarfile
from pathlib import Path, PurePosixPath

VERSION = "1.58.2"
# Official registry /<package>/1.58.2 metadata independently retrieved;
# verified actual compressed sizes, file counts and total expanded bytes.
PINS = {
    "playwright": (844889, 182, 3720161, "vA30H8Nvkq/cPBnNw4Q8TWz1EJyqgpuinBcHET0YVJVFldr8JDNiU9LaWAE1KqSkRYazuaBhTpB5ZzShOezQ6A=="),
    "playwright-core": (2208739, 363, 9312969, "yZkEtftgwS8CsfYo7nm0KE8jsvm6i/PTgVtB8DL726wNf6H2IMsDuxCpJj59KDaxCtSnrWan2AeDqM7JBaultg=="),
}
def need(test, message):
    if not test: raise RuntimeError(message)

def ordinary(path, directory=False):
    st=path.lstat()
    need(not path.is_symlink() and not getattr(st, "st_file_attributes", 0)&0x400 and
         (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode) and st.st_nlink==1),
         "exact plain fixture input required")
    return st

def archive_name(name): return f"{name}-{VERSION}.tgz"

def archive_rows(path, name):
    sz,count,total,integrity=PINS[name]
    need(ordinary(path).st_size==sz,"exact npm tarball length")
    b=path.read_bytes()
    need(len(b)==sz and base64.b64encode(hashlib.sha512(b).digest()).decode("ascii")==integrity,"exact official npm SHA512")
    rows={};aliases=set();size=0
    with tarfile.open(fileobj=io.BytesIO(b), mode="r:gz") as t:
        for i in t:
            need(i.isfile() and not i.issparse() and i.name.startswith("package/"),"only regular package members")
            rel=i.name[len("package/"):]
            p=PurePosixPath(rel)
            need(str(p)==rel and not p.is_absolute() and len(rel)<=220 and all(
                c not in ("",".","..") and not c.endswith((" ",".")) and
                all(32<=ord(x)<127 and x not in '\\:<>"|?*' for x in c)
                for c in p.parts),"unsafe package path")
            need(p.suffix.casefold()!=".exe" and rel.casefold() not in aliases,"duplicate/executable package member")
            aliases.add(rel.casefold())
            size+=i.size
            need(0<=i.size<=total and size<=total and len(rows)<count,"bounded package member")
            f=t.extractfile(i);need(f is not None,"missing tar entry")
            data=f.read(i.size+1)
            need(len(data)==i.size,"exact package entry length")
            rows[rel]=data
    need(len(rows)==count and size==total,"exact npm expanded package inventory")
    m=json.loads(rows["package.json"])
    need(m["name"]==name and m["version"]==VERSION,"exact npm package identity")
    need(m.get("dependencies",{})==({"playwright-core":VERSION} if name=="playwright" else {}),"exact dependencies")
    if name=="playwright-core":
        browsers=json.loads(rows["browsers.json"])["browsers"]
        chrome=[x for x in browsers if x["name"]=="chromium"]
        need(len(chrome)==1 and chrome[0]["revision"]=="1208" and chrome[0]["browserVersion"]=="145.0.7632.6","exact pinned Chromium revision")
    return rows

def verify_install(root):
    ordinary(root,True)
    modules=root/"node_modules"
    ordinary(modules,True)
    need({p.name for p in modules.iterdir()}==set(PINS),"exact two package trees")
    for name in PINS:
        rows=archive_rows(root/archive_name(name),name)
        pkg=modules/name;ordinary(pkg,True)
        actual={}; expected_dirs=set()
        for rel in rows:
            expected_dirs.update(x.as_posix() for x in PurePosixPath(rel).parents if x.as_posix()!=".")
        actual_dirs=set()
        for p in pkg.rglob("*"):
            if p.is_dir():
                ordinary(p,True);actual_dirs.add(p.relative_to(pkg).as_posix());continue
            ordinary(p)
            rel=p.relative_to(pkg).as_posix()
            need(rel in rows and rel not in actual,"unlisted installed package file")
            actual[rel]=p.read_bytes()
        need(actual==rows and actual_dirs==expected_dirs,"exact installed package bytes and directories")
    return modules

def install(tarballs, root):
    ordinary(tarballs,True)
    need(not root.exists() and root.parent.is_dir(),"fresh fixture tool directory")
    root.mkdir();modules=root/"node_modules";modules.mkdir()
    for name in PINS:
        src=tarballs/archive_name(name);rows=archive_rows(src,name)
        with (root/archive_name(name)).open("xb") as f:f.write(src.read_bytes())
        pkg=modules/name;pkg.mkdir()
        for rel,data in rows.items():
            dest=pkg.joinpath(*PurePosixPath(rel).parts);dest.parent.mkdir(parents=True,exist_ok=True)
            with dest.open("xb") as f:f.write(data)
    verify_install(root)
    print(f"EXACT FIXTURE PLAYWRIGHT {VERSION}; two verified SHA512 packages, Chromium 1208")

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("tarballs",type=Path);p.add_argument("root",type=Path)
    a=p.parse_args();install(a.tarballs.resolve(),a.root.resolve())

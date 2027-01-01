#!/usr/bin/env python3
"""Verify the exact source-built staged runtime; no execution or provider I/O."""
import hashlib,json,pathlib,re,stat,sys
PIN="3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5"
def fail(message):raise ValueError(message)
def require(x,message):
    if not x:fail(message)
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def plain(p):
    s=p.lstat()
    require(not p.is_symlink() and not getattr(s,'st_file_attributes',0)&0x400,"reparse")
    return s
root=pathlib.Path(sys.argv[1]);require(stat.S_ISDIR(plain(root).st_mode),"root")
mf=root/'manifest.json'
require(sha(mf)==PIN,"manifest pin")
m=json.loads(mf.read_bytes())
require(m['runtimeKind']=='scancore-tsugi-v2' and len(m['files'])==247 and len(m['classpath'])==62,"manifest shape")
expected={'manifest.json'};total=0
for row in m['files']:
    path=row['path'];parts=path.split('/')
    require(all(re.fullmatch(r'[A-Za-z0-9_.+-]+',p) and p not in ('.','..') for p in parts) and parts[0] in ('jre','host','licenses') and path.casefold() not in {x.casefold() for x in expected},"manifest relative path")
    p=root/path;s=plain(p)
    require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_size==row['bytes'] and sha(p)==row['sha256'],"asset bytes")
    expected.add(path);total+=s.st_size
require(total<=512*1024*1024,"runtime cap")
actual=set();dirs=set()
for p in root.rglob('*'):
    s=plain(p)
    require(stat.S_ISDIR(s.st_mode) or stat.S_ISREG(s.st_mode),"runtime special file")
    if stat.S_ISREG(s.st_mode):actual.add(p.relative_to(root).as_posix())
    else:dirs.add(p.relative_to(root).as_posix())
require(actual==expected,"exact runtime inventory")
expected_dirs={parent.as_posix() for name in expected for parent in pathlib.PurePosixPath(name).parents if parent.as_posix()!="."}
require(dirs==expected_dirs,"exact runtime directory inventory")
cp=m['classpath'];require(len(set(cp))==len(cp) and all(x.startswith('host/') and x.endswith('.jar') and x in expected for x in cp),"ordered classpath")
require({x for x in expected if x.startswith('host/') and x.lower().endswith('.jar')}==set(cp),"no alternate jars")
require('licenses/source-checkpoint.zip' in expected and 'licenses/SOURCE-PROVENANCE.txt' in expected,"source notice")
print("EXACT_PRIVATE_SCANCORE_RUNTIME_247_FILES_62_CLASSPATH",PIN)

"""Stage exact ordinary fixture tools and renderer input; never touch a user PC."""
import argparse, hashlib, os, runpy, shutil, stat, sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent
def need(v,m):
    if not v:raise RuntimeError(m)
def plain(path,folder=False,source=False):
    st=path.lstat();need(not path.is_symlink() and not getattr(st,'st_file_attributes',0)&0x400 and (stat.S_ISDIR(st.st_mode) if folder else stat.S_ISREG(st.st_mode) and (source or st.st_nlink==1)),'exact ordinary input');return st
def within(path,base):return path==base or base in path.parents
def copyfile(src,dest):
    plain(src,source=True);dest.parent.mkdir(parents=True,exist_ok=True)
    with src.open('rb') as r,dest.open('xb') as w:shutil.copyfileobj(r,w)
def tree(src,dst,exclude=(),allowed_exe=None):
    plain(src,True);dst.mkdir(parents=True,exist_ok=False)
    for p in sorted(src.iterdir(),key=lambda x:x.name.casefold()):
        if p.name in exclude:continue
        if p.is_dir():tree(p,dst/p.name,allowed_exe=allowed_exe)
        elif allowed_exe is not None and p.suffix.lower()=='.exe' and p.resolve()!=allowed_exe:continue
        else:copyfile(p,dst/p.name)
def main(a):
    need(sys.platform=='win32' and os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted','hosted Windows only')
    stage=a.stage.resolve();need((stage/'contained-manifest.tsv').is_file() and (stage/'contained-stage').is_dir() and not (stage/'all-inputs.tsv').exists(),'exact fresh native stage')
    tc=Path(os.environ['RUNNER_TOOL_CACHE']).resolve();tmp=Path(os.environ['RUNNER_TEMP']).resolve()
    node=a.node.resolve();python=a.python.resolve();chrome=a.chrome.resolve();web=a.web.resolve()
    need(within(node,tc) and node.name.lower()=='node.exe' and within(python,tc) and python.name.lower()=='python.exe' and within(chrome,tmp) and chrome.name.lower()=='chrome.exe','exact hosted tool roots')
    need(chrome==tmp/'scancore-browser'/'chromium-1208'/'chrome-win64'/'chrome.exe','exact pinned Playwright Chromium path')
    copyfile(node,stage/'tools/node/node.exe')
    py=python.parent
    for p in sorted(py.iterdir(),key=lambda x:x.name.casefold()):
        if p.name.lower()=='python.exe' or (p.suffix.lower()=='.dll' and p.name.lower().startswith(('python','vcruntime'))):copyfile(p,stage/'tools/python'/p.name)
    tree(py/'DLLs',stage/'tools/python/DLLs',allowed_exe=python)
    tree(py/'Lib',stage/'tools/python/Lib',exclude=('site-packages','__pycache__'),allowed_exe=python)
    tree(chrome.parent,stage/'tools/chrome',allowed_exe=chrome)
    need({p.relative_to(stage).as_posix().casefold() for p in (stage/'tools').rglob('*') if p.is_file() and p.suffix.lower()=='.exe'}=={'tools/node/node.exe','tools/python/python.exe','tools/chrome/chrome.exe'},'exact three ordinary tool executables')
    tree(web/'dist-standalone',stage/'web/dist-standalone')
    copyfile(web/'package.json',stage/'web/package.json')
    copyfile(web/'tests/reader-browser-smoke.mjs',stage/'web/tests/reader-browser-smoke.mjs')
    # Fixture-only pinned packages are outside the app workspace. Re-verify
    # every file against the original SHA512-pinned tarballs after browser
    # install. Stage only the exact physical package trees, not npm metadata,
    # package tarballs, lifecycle scripts run results or package cache.
    playwright=a.playwright
    plain(playwright,True)
    need(playwright.resolve()==tmp/'scancore-playwright-1.58.2','exact hosted fixture package root')
    verify=runpy.run_path(str(ROOT/'install-pinned-playwright.py'))['verify_install']
    modules=verify(playwright.resolve())
    for name in ('playwright','playwright-core'):
        tree(modules/name,stage/'web/node_modules'/name)
    for name in ('windows_host_adapter.py','renderer-proof-windows.mjs','TestSource.java','cover.png','original-slot-0.png','original-slot-1.png','original-slot-2.png'):
        copyfile(ROOT/'comparator'/name,stage/'fixture'/name)
    copyfile(ROOT/'worker.ps1',stage/'fixture/worker.ps1')
    rows=[];total=0
    for p in sorted(stage.rglob('*')):
        if p.is_dir():plain(p,True);continue
        st=plain(p);total+=st.st_size
        with p.open('rb') as f:h=hashlib.file_digest(f,'sha256').hexdigest()
        rows.append((p.relative_to(stage).as_posix(),st.st_size,h))
    need(250<=len(rows)<=30000 and total<=3*1024**3,'bounded entire prepared input')
    need(len({p.casefold() for p,_,_ in rows})==len(rows),'casefold file identities')
    out=''.join(f'{p}\t{n}\t{h}\n' for p,n,h in sorted(rows)).encode('utf-8')
    (stage/'all-inputs.tsv').write_bytes(out)
    print(hashlib.sha256(out).hexdigest())
if __name__=='__main__':
    p=argparse.ArgumentParser()
    for n in ('stage','node','python','chrome','web','playwright'):p.add_argument(n,type=Path)
    main(p.parse_args())

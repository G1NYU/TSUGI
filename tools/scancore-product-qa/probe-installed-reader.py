"""Actual standard-account installed TSUGI UIA acceptance; no fixture/debug/IPC.
Only independently authorized public CC BY Pepper&Carrot English Episode 1.
No provider/media fetching by the test driver; all requests via installed app.
Every screen image stays in memory. Report only UIA labels, dimensions/hash and
fresh-process resume. Prior independent native byte hashes are separate proof.
"""
from __future__ import annotations
import hashlib, json, os, re, subprocess as sp, sys, time
from pathlib import Path
import site
site.addsitedir(str(Path(__file__).parent/"python-deps"))
from pywinauto import Desktop
from PIL import Image,ImageGrab,ImageChops,ImageStat
from probe_portable_reader import ReaderUI,until,active_root,windows_of,request_close,win32
SOURCE="279282683217001983"
PKG="eu.kanade.tachiyomi.extension.all.peppercarrot"
JAR_SHA="2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4"
SIGNER="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"
REPO="https://github.com/keiyoushi/extensions/raw/repo/index.pb"
BASE="https://www.peppercarrot.com"
TITLE="Pepper&Carrot"
CHAPTER="Episode 1: The Potion of Flight"
NATIVE_RECEIPT_SHA="d76438cdd02f3d67830ac8e90b2e1af73c7344ad966e3f5b9fdaac532d5e3684"
PAGE_DIMS=[(1100,765),(1200,287),(1200,1660),(1200,1660),(1200,1660),(1200,24)]
COVER_DIMS=(747,1080)

def single(ui,label,kind="Button",partial=False,timeout=60):
    from comtypes import COMError
    from pywinauto.findwindows import ElementNotFoundError
    state="no foreground"
    def get():
        nonlocal state
        if active_root()!=ui.hwnd:
            state="no foreground"
            return None
        try:
            named=[]
            try:
                controls=ui.root.descendants(control_type=kind)
            except KeyError as exc:
                if exc.args!=(None,):raise
                state="UIA control type disappeared during enumeration"
                return None
            for c in controls:
                name=c.element_info.name
                if name and (label in name if partial else label==name):
                    named.append(c)
            enabled=[c for c in named if c.is_enabled()]
            visible=[c for c in enabled if c.is_visible()]
            state=f"named={len(named)} enabled={len(enabled)} visible={len(visible)}"
            if active_root()!=ui.hwnd:return None
            if len(visible)==1:return visible[0]
            if kind in ("Button","Image") and len(enabled)==1:
                enabled[0].iface_scroll_item.ScrollIntoView()
        except (COMError,ElementNotFoundError) as exc:
            state=type(exc).__name__
        return None
    try:
        return until(get,timeout)
    except AssertionError as exc:
        raise AssertionError(f"Expected unique foreground {kind}: {label} ({state})") from exc

def click(ui,label,partial=False,timeout=60):
    single(ui,label,partial=partial,timeout=timeout).invoke()

def select_option(ui,label,partial=False):
    option=single(ui,label,partial=partial)
    if option.get_toggle_state()==0:
        option.toggle()
    until(lambda: single(ui,label,partial=partial,timeout=5).get_toggle_state()==1,
          10,f"Reader option did not become selected: {label}")

def text(ui,label,partial=False,timeout=60):
    return ui.wait(label,partial=partial,timeout=timeout)

def native_yes(proc,title,required):
    def find():
        return next((h for h,t in windows_of(proc.pid).items() if t==title and active_root()==h),None)
    hwnd=until(find,120,"Expected exact native consent dialog: "+title)
    win=Desktop(backend="uia",allow_magic_lookup=False).window(handle=hwnd).wrapper_object()
    # Do not log or persist dialog content; require exact immutable scope text
    # before selecting approval of the user-authorized disposable source.
    body="\n".join(c.element_info.name for c in win.descendants() if c.element_info.name)
    if not all(token in body for token in required):raise AssertionError("Native consent identity differs: "+title)
    yes=[c for c in win.descendants(control_type="Button") if c.element_info.name in ("Yes","&Yes") and c.is_enabled()]
    assert len(yes)==1 and active_root()==hwnd
    yes[0].invoke()

def launch(exe):
    env=dict(os.environ)
    for key in ("AIOSTREAMS_WEB_DIR","WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"):
        env.pop(key,None)
    proc=sp.Popen([str(exe)],cwd=exe.parent,env=env)
    try:
        hwnd=until(lambda:next((h for h,t in windows_of(proc.pid).items() if t.lower()=="tsugi"),None),45,"Installed app main window missing")
        until(lambda:active_root()==hwnd,15,"Installed app must own foreground")
        return proc,ReaderUI(hwnd)
    except BaseException:
        proc.terminate();proc.wait(timeout=10);raise

def close_from_chapter(proc,ui):
    click(ui,"Chapters")
    # The chapter title is already visible while the reader is still saving.
    single(ui,"Start or resume reading")
    text(ui,CHAPTER,partial=True)
    assert proc.poll() is None
    request_close(ui.hwnd)
    assert proc.wait(timeout=35)==0,"Installed Reader did not close normally"

def select_repo_and_source(proc,ui):
    ui.enter()
    click(ui,"Browse")
    click(ui,"Add sources")
    select_option(ui,"Mihon")
    # Fresh account must use normal registered official repo action, never DB injection.
    click(ui,"Add Keiyoushi repository")
    native_yes(proc,"Tsugi reading repository",[REPO,SIGNER])
    text(ui,"Verified reading: English, Episode 1",partial=True)
    click(ui,"Install")
    native_yes(proc,"Tsugi extension installation",[PKG,"1.6.2","106002",JAR_SHA,SIGNER,REPO,SOURCE])
    click(ui,"Open source")
    text(ui,"Network permissions")
    click(ui,"Review network access")
    native_yes(proc,"Tsugi source metadata access",[PKG,SOURCE,BASE])
    native_yes(proc,"Tsugi source media access",[SOURCE,BASE,"six reviewed English Episode 1 page images and one independently pinned cover image"])
    text(ui,"Network permission approved")
    click(ui,"Close")
    # Open only the selected sole official source, not a random global search.
    text(ui,"Your sources")
    source=single(ui,PKG,partial=True)
    assert TITLE in source.element_info.name and "Verified reading: English, Episode 1" in source.element_info.name
    source.invoke()
    text(ui,"This source does not support search.",partial=True)
    # Scroll the catalogue footer into view so the single lazy card above it can load.
    footer=ui.wait("Next","Button",timeout=60)
    if active_root()==ui.hwnd and not footer.is_visible():
        footer.iface_scroll_item.ScrollIntoView()

def rectangle_image(ui,label,dims,thin=False):
    """Actual accessible source image bounds and visible screen pixels; no media output."""
    state="no foreground"
    def sample():
        nonlocal state
        if active_root()!=ui.hwnd:return None
        try:
            c=single(ui,label,"Image",timeout=.4)
            r=c.rectangle(); user,ct,t=win32(); bounds,top=t.RECT(),t.POINT(0,0)
            if not (user.GetClientRect(ui.hwnd,ct.byref(bounds)) and user.ClientToScreen(ui.hwnd,ct.byref(top))):return None
            left,upper,right,lower=r.left,r.top,r.right,r.bottom
            w,h=right-left,lower-upper
            state=f"bounds={w}x{h}"
            if w<80 or h<(4 if thin else 40):return None
            if (left<top.x or upper<top.y or right>top.x+bounds.right or lower>top.y+bounds.bottom):
                state+=" clipped"
                c.iface_scroll_item.ScrollIntoView()
                return None
            ratio=dims[0]/dims[1]
            # Fit height uses object-fit:contain. Wide pages can have vertical
            # padding inside the UIA image rectangle, especially the last strip.
            if dims in PAGE_DIMS and ratio>1 and w/h<ratio:
                content_height=round(w/ratio)
                padding=(h-content_height)//2
                if padding>4:
                    for y in (upper+padding-3,lower-padding+1):
                        edge=ImageGrab.grab(bbox=(left+2,y,right-2,y+2)).convert("RGB")
                        if max(ImageStat.Stat(edge).stddev)>3:return None
                upper+=padding
                h=content_height
                lower=upper+h
                if h<(4 if thin else 40):return None
            if abs(w/h-ratio)/ratio>(.35 if thin else .20):return None
            # Reading page images use Fit height (all image bounds in owned HWND).
            state+=" pixel check"
            raw=ImageGrab.grab(bbox=(left,upper,right,lower)).convert("RGB")
            inset=max(1,min(w//12,h//12))
            interior=raw.crop((inset,inset,w-inset,h-inset))
            normalized=interior.resize((32,32),Image.Resampling.BILINEAR)
            stat=ImageStat.Stat(normalized)
            if not thin:
                colors=normalized.getcolors(1024)
                if colors is None or len(colors)<24 or max(stat.stddev)<9:return None
            else:
                # The actual source's final image is a 1200x24 JPEG strip,
                # potentially uniform; require a visible boundary against its
                # surrounding reader backdrop, not fake color entropy.
                if upper-3<top.y or lower+3>top.y+bounds.bottom:return None
                surround=ImageGrab.grab(bbox=(left,upper-3,right,upper-1)).convert("RGB")
                delta=sum(abs(a-b) for a,b in zip(stat.mean,ImageStat.Stat(surround).mean))/3
                if delta<12:return None
            evidence={"label":label,"width":w,"height":h,"normalizedRgbSha256":hashlib.sha256(normalized.tobytes()).hexdigest()}
            return normalized,evidence
        except AssertionError as exc:
            state=str(exc)
        except OSError:
            state="screen capture failed"
        return None
    try:
        return until(sample,75)
    except AssertionError as exc:
        if active_root()==ui.hwnd:
            for marker in ("Could not load this source","No manga found.","Source cover for ","Cover unavailable","Cover failed to load","Loading cover",TITLE):
                if ui.find(marker,partial=True) is not None:
                    state+=f" [{marker}]"
            if dims!=COVER_DIMS:
                for marker in ("Reader settings","Retry page","Reader manifest changed","Review this source","Resume reading "+TITLE,CHAPTER,*(f"Reading page {n}" for n in range(1,7))):
                    if ui.find(marker,partial=True) is not None:
                        state+=f" [{marker}]"
            logs=Path(os.environ["LOCALAPPDATA"])/"TSUGI"/"logs"
            stages={"manifest-request","manifest-shape","manifest-validation","native-image-decode","prepare-image","request-route","request-headers","request-scheduling","redirect-policy","operation","host-request","receipt-or-decode","broker-operation","source-callback","host-wait","host-exchange"}
            reasons={"invalid-metadata","reviewed-policy","image-limit","image-format","session-changed","image-decode","native-failure","permission-or-origin-review","host-request","timeout","pipe-or-protocol",
                     "Rejected","Busy","Cancelled","Timeout","Unavailable","AccessDenied","TooLarge","UnsupportedContent"}
            for log in logs.glob("aiostreams-desktop-*.log"):
                for stage,reason in re.findall(r"Native Reader (?:op=(?:[Cc]over|[Cc]hapter|[Pp]age|[Mm]anga|details)|broker) stage=([a-z-]+) reason=([A-Za-z-]+)$",log.read_text(errors="replace"),re.M):
                    if stage in stages and reason in reasons:
                        state+=f" [{stage}/{reason}]"
        raise AssertionError(f"Unverified image {label}: {state}") from exc

def same_image(a,b):
    # Bilinear normalization is a visual receipt, not a provider byte hash.
    return sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3<3

def run(exe,out):
    assert os.name=="nt" and os.environ.get("GITHUB_ACTIONS")=="true"
    assert exe.name=="Tsugi.exe" and not (exe.parent.parent/".portable").exists()
    assert not out.exists() and out.name=="SCANCORE-INSTALLED-READER.json"
    proc=ui=None
    try:
        proc,ui=launch(exe)
        select_repo_and_source(proc,ui)
        # Native source-only alt label: no generic fallback or metadata artwork.
        cover,cover_evidence=rectangle_image(ui,"Source cover for "+TITLE,COVER_DIMS)
        click(ui,"Source cover for "+TITLE,partial=True)
        text(ui,CHAPTER,partial=True)
        click(ui,"Add to library")
        click(ui,"Start or resume reading")
        text(ui,CHAPTER,partial=True)
        single(ui,"Reader settings").iface_expand_collapse.Expand()
        select_option(ui,"Single",partial=True)
        select_option(ui,"Fit height")
        click(ui,"Close settings")
        evidence=[];pixels=[]
        for i,dims in enumerate(PAGE_DIMS):
            page,p=rectangle_image(ui,f"Reading page {i+1}",dims,thin=i==5)
            evidence.append(p);pixels.append(page)
            if i<5:click(ui,"Next page")
        assert len({p["normalizedRgbSha256"] for p in evidence})==6,"Visible pages did not differ"
        # Do not mark the chapter finished. Back to verified page4, save through
        # normal reader close and terminate the application normally.
        click(ui,"Previous page")
        rectangle_image(ui,"Reading page 5",PAGE_DIMS[4])
        click(ui,"Previous page")
        mid,middle_evidence=rectangle_image(ui,"Reading page 4",PAGE_DIMS[3])
        assert same_image(mid,pixels[3]),"Page4 changed within chapter"
        first_pid=proc.pid;close_from_chapter(proc,ui);proc=None
        proc,ui=launch(exe)
        assert proc.pid!=first_pid
        ui.enter()
        click(ui,"Library")
        click(ui,"Resume reading "+TITLE)
        reopened,resume_evidence=rectangle_image(ui,"Reading page 4",PAGE_DIMS[3])
        assert same_image(mid,reopened),"Fresh-process resume visible page mismatch"
        close_from_chapter(proc,ui);proc=None
        record={"sourceCommit":os.environ["GITHUB_SHA"],"actualInstalledApp":True,"scope":"peppercarrot-en-episode-1",
                "actualVisiblePages":6,"resumePage":4,"freshProcessResume":True,"coverVisible":True,
                "priorNativeReceiptSha256":NATIVE_RECEIPT_SHA,"rawProviderBytesVerifiedInThisTest":False,
                "mediaArtifacts":0,"cover":cover_evidence,"pages":evidence,"middle":middle_evidence,"resume":resume_evidence,
                "creator":"David Revoy (art, scenario, Hereva creation)","license":"https://creativecommons.org/licenses/by/4.0/",
                "creditUrl":"https://www.peppercarrot.com/en/webcomic-sources/ep01_Potion-of-Flight.html"}
        out.write_text(json.dumps(record,separators=(",",":"))+"\n",encoding="utf-8")
        print("PASS actual installed normal TSUGI app source cover, six visible pages and fresh-process page4 resume; hashes only.")
    finally:
        if proc is not None and proc.poll() is None:
            owned=next(iter(windows_of(proc.pid)),None)
            if owned:request_close(owned)
            try:proc.wait(timeout=12)
            except sp.TimeoutExpired:
                proc.terminate();proc.wait(timeout=10)

if __name__=="__main__":
    if len(sys.argv)!=3:raise SystemExit("Exact installed exe and receipt path required")
    run(Path(sys.argv[1]).resolve(strict=True),Path(sys.argv[2]))

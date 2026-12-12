"""Diagnostic only; switch Wry to the visual controller in one Windows test arm.

Never alter the global Cargo cache: copy the checksummed Wry package into
this disposable Actions checkout. Leave the existing app and WRY child HWND
unchanged in the stock arm. No production release workflow uses this.
"""
import hashlib
from pathlib import Path
import shutil
import sys
import tomllib

MODE = sys.argv[1]
DESKTOP = Path(__file__).resolve().parents[1]
LOCK = DESKTOP / "Cargo.lock"
ORIGINAL_LOCK = DESKTOP / "Cargo.lock.before-tsugi-window-visual-test"

def exact_change(s, old, new):
    assert s.count(old) == 1, f"Expected one pinned anchor: {old[:80]}"
    return s.replace(old,new,1)

if MODE == "--verify-lock":
    baseline=tomllib.loads(ORIGINAL_LOCK.read_text(encoding="utf-8"))
    candidate=tomllib.loads(LOCK.read_text(encoding="utf-8"))
    wry=[p for p in baseline["package"] if p["name"]=="wry"]
    assert len(wry)==1 and wry[0]["version"]=="0.57.0"
    wry[0].pop("source")
    wry[0].pop("checksum")
    assert candidate==baseline,"Diagnostic changed an unrelated pinned dependency"
    print("Only Wry's local source provenance changed.")
elif MODE == "--prepare":
    source=Path(sys.argv[2]).resolve(strict=True)
    crate=tomllib.loads((source/"Cargo.toml").read_text(encoding="utf-8"))
    assert crate["package"]["name"]=="wry" and crate["package"]["version"]=="0.57.0"
    item=source/"src"/"webview2"/"mod.rs"
    content=item.read_bytes()
    blob=hashlib.sha1(b"blob "+str(len(content)).encode("ascii")+b"\x00"+content).hexdigest()
    assert blob=="77eb9f5396b55d0c95e41b827dd50601222a7e25",f"Wry source hash differs: {blob}"
    target=DESKTOP/"tsugi-window-diagnostic-wry"
    assert not target.exists(), "Use a fresh disposable runner workspace."
    shutil.copytree(source,target)
    shutil.copyfile(Path(__file__).with_name("wry-0.57.0-composition.rs.txt"),target/"src"/"webview2"/"mod.rs")
    manifest=target/"Cargo.toml"
    original=manifest.read_text(encoding="utf-8")
    manifest.write_text(exact_change(original,'"Win32_Graphics_Gdi",','"Win32_Graphics_Gdi",\n    "Win32_Graphics_DirectComposition",\n    "Win32_Graphics_Dxgi",'),encoding="utf-8")
    shutil.copyfile(LOCK,ORIGINAL_LOCK)
    workspace_manifest=DESKTOP/"Cargo.toml"
    root_data=workspace_manifest.read_text(encoding="utf-8")
    assert "[patch.crates-io]" not in root_data
    workspace_manifest.write_text(root_data+'\n[patch.crates-io]\nwry = { path = "tsugi-window-diagnostic-wry" }\n',encoding="utf-8")
else:
    raise SystemExit("Expected --prepare or --verify-lock")

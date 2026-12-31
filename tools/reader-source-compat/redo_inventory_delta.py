"""Compare exact compiled old/new Redo inventory. Metadata only; no provider opened."""
import json
import os
from pathlib import Path
import subprocess
import sys

OLD = "d036a84e907d3a01751ba5cfd1606d65b163d703"
NEW = "e933e8844f9bfd5d0efa8371e13fa2ecc0dbfbf0"
TARGETS = {"WEBNEX", "WEEBCENTRAL", "ATSUMOE", "MANGAGO", "MANGADNA",
           "MANGAKAKALOT", "MANGAKAKALOTTV", "MANGAGEKO", "FLAMECOMICS"}

def require(ok, message):
    if not ok:
        raise ValueError(message)

def read_inventory(stage, java, revision):
    stage = stage.resolve()
    root = stage / "reader-redo"
    manifest = json.loads((stage / "reader-redo-source/PACKAGE-MANIFEST.json").read_bytes())
    require(manifest["revision"] == revision, "Incorrect stage revision")
    cp = os.pathsep.join(str(root / row["path"]) for row in manifest["files"])
    env = os.environ.copy()
    for name in ("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "CLASSPATH",
                 "GH_TOKEN", "GITHUB_TOKEN"):
        env.pop(name, None)
    process = subprocess.run(
        [str(java.resolve()), "-Xmx512m", "-Djava.awt.headless=true", "-cp", cp,
         "org.tsugi.reader.redo.InventoryGate"], input=b"\x01", capture_output=True,
        cwd=root, env=env, timeout=60, check=True)
    require(0 < len(process.stdout) <= 8 * 1024 * 1024 + 1, "Inventory size")
    document = json.loads(process.stdout)
    nodes = document["nodes"]
    require(document["engine"] == "kotatsu-redo" and document["apiVersion"] == 2
            and document["complete"] is True and document["revision"] == revision[:10]
            and 1000 < len(nodes) == document["totalCount"] <= 10000, "Inventory identity")
    rows = {n["identity"]["id"]: n for n in nodes}
    require(len(rows) == len(nodes) and all(n["identity"]["kind"] == "source"
        and n["identity"]["engine"] == "kotatsu-redo" for n in nodes), "Duplicate or foreign identity")
    return rows

def eligible(row):
    # Mirrors pinned Rust RedoRegistry::is_supported. Not live reading status.
    return not row["upstreamBroken"] and bool(row["domains"]) and row["contentType"] not in ("BOOK", "NOVEL")

def summary(rows):
    return {"total": len(rows), "eligible": sum(eligible(r) for r in rows.values()),
            "englishEligible": sum(eligible(r) and r["lang"] == "en" for r in rows.values()),
            "broken": sum(r["upstreamBroken"] for r in rows.values())}

def main():
    old, new, java, output = map(Path, sys.argv[1:])
    a, b = read_inventory(old, java, OLD), read_inventory(new, java, NEW)
    removed = sorted(a.keys() - b.keys())
    added = sorted(b.keys() - a.keys())
    changed = {k: {"old": a[k], "new": b[k]} for k in sorted(a.keys() & b.keys()) if a[k] != b[k]}
    result = {"oldRevision": OLD, "newRevision": NEW, "old": summary(a), "new": summary(b),
              "removedIds": removed, "addedIds": added, "changedDescriptors": changed,
              "eligibilityGained": sorted(k for k in a.keys() & b.keys() if not eligible(a[k]) and eligible(b[k])),
              "eligibilityLost": sorted(k for k in a.keys() & b.keys() if eligible(a[k]) and not eligible(b[k])),
              "targetRows": {k: {"old": a.get(k), "new": b.get(k)} for k in sorted(TARGETS)},
              "verifiedLiveReading": False}
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k:result[k] for k in ("old","new","removedIds","addedIds","eligibilityGained","eligibilityLost")}))
    require(TARGETS <= a.keys() and TARGETS <= b.keys(), "Known target IDs changed")
    require(not removed, "Stable source IDs removed; do not activate without explicit review")
    for identity in TARGETS:
        require(a[identity]["contentType"] == b[identity]["contentType"]
                and a[identity]["lang"] == b[identity]["lang"], "Target source type/language identity changed")
        require(set(a[identity]["domains"]) & set(b[identity]["domains"]),
                "Target default domain changed without overlap")

if __name__ == "__main__":
    main()

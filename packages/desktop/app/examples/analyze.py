"""Summarize content-free native timings, one process/physical replay arm per log."""
import argparse
import json
from pathlib import Path
from statistics import median

MARK = "WATCH_RESTORE_STAGE "
KEYS = set("id phase at_us peer peer_at_us started_us main_us json_us base64_us png_us stream_us valid".split())


def parse(text):
    traces = {}
    for line in text.splitlines():
        if MARK not in line:
            continue
        row = dict(part.split("=", 1) for part in line.split(MARK, 1)[1].split())
        if set(row) != KEYS:
            raise ValueError("unrecognized timing row schema")
        if row["valid"] not in ("-", "true", "false"):
            raise ValueError("invalid capture status")
        for key in KEYS - {"phase", "valid"}:
            row[key] = None if row[key] == "-" else int(row[key])
            if row[key] is not None and row[key] < 0:
                raise ValueError("negative timing counter")
        if not row["id"] or row["at_us"] is None:
            raise ValueError("missing trace id or timestamp")
        traces.setdefault(row["id"], []).append(row)
    for trace in traces.values():
        roots = [r for r in trace if r["phase"] in ("Request", "Prepare")]
        if len(roots) != 1 or roots[0] is not trace[0]:
            raise ValueError("trace lacks one unique start; use one process per log")
    return traces


def one(rows, phase, required=False):
    found = [row for row in rows if row["phase"] == phase]
    if len(found) > 1 or (required and not found):
        raise ValueError(f"expected exactly one {phase} stage")
    return found[0] if found else None


def summarize(guard_log, witnesses, expected_mode):
    traces = parse(guard_log)
    roots = [trace for trace in traces.values() if trace[0]["phase"] == "Request"]
    witnesses = [row for row in witnesses if row["phase"].endswith("-04-restore-windowed")]
    if len(roots) != 5 or len(witnesses) != 5:
        raise ValueError("need five instrumented requests and five physical Restore witnesses")
    if len({r["phase"] for r in witnesses}) != 5:
        raise ValueError("duplicate physical witness")
    if any(not row["guardObserved"] or not isinstance(row["inputToLivePaintMs"], (int, float))
           or row["inputToLivePaintMs"] < 0 for row in witnesses):
        raise ValueError("missing opaque cover or live pixels")
    stages = []
    for req in roots:
        mode = one(req, expected_mode, required=True)
        surface = one(req, "Surface", required=True)
        forward = one(req, "Forward", required=True)
        if any(one(req, phase) for phase in ("Budget", "Retained", "Uncovered", "SurfaceRejected")):
            raise ValueError("non-comparable fallback or budget exhaustion")
        peer = traces.get(mode["peer"], [])
        if not peer or peer[0]["phase"] != "Prepare" or mode["peer_at_us"] is None:
            raise ValueError("cache/join stage lacks a linked native preview")
        captured = [r for r in peer if r["phase"] in ("Fast", "Preview") and r["valid"] == "true"]
        if len(captured) != 1:
            raise ValueError("no unique valid capture for preview")
        cap = captured[0]
        if any(r["phase"] in ("FastStale", "PreviewStale") for r in peer):
            raise ValueError("preview rejected as stale")
        if cap["started_us"] is None or cap["main_us"] is None or surface["main_us"] is None or forward["main_us"] is None:
            raise ValueError("required stage clock missing")
        callback = cap["started_us"] + cap["main_us"]
        # The stage row may be emitted after native forwarding; its at_us is NOT callback completion.
        request_origin_on_peer = mode["peer_at_us"] - mode["at_us"]
        after_request = max(0, callback - request_origin_on_peer)
        before_cover = surface["at_us"] - surface["main_us"]
        if before_cover < 0 or forward["at_us"] < surface["at_us"]:
            raise ValueError("guard stage order invalid")
        stages.append({
            "capture_backend": cap["phase"],
            "callback_after_request_ms": after_request / 1000,
            "request_to_cover_start_ms": before_cover / 1000,
            "cover_creation_ms": surface["main_us"] / 1000,
            "forward_call_ms": forward["main_us"] / 1000,
            **{name.removesuffix("_us") + "_ms": (cap[name] / 1000 if cap[name] is not None else None)
               for name in ("json_us", "base64_us", "png_us", "stream_us")},
        })
    # Keep physical click and native stage samples distinct; no assumed click-ID matching.
    return {"count": len(stages), "mode": expected_mode, "native_samples": stages,
            "physical_live_median_ms": median(r["inputToLivePaintMs"] for r in witnesses)}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("log", type=Path)
    cli.add_argument("witnesses", type=Path)
    cli.add_argument("mode", choices=["Cached", "JoinPending"])
    args = cli.parse_args()
    print(json.dumps(summarize(args.log.read_text(encoding="utf-8-sig"),
                               json.loads(args.witnesses.read_text(encoding="utf-8-sig")), args.mode), indent=2))

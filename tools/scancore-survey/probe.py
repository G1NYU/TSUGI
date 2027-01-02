# Private compatibility survey. Only the parent can fetch public same-host GETs.
import collections
import concurrent.futures
import hashlib
import io
import ipaddress
import json
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from PIL import Image

SIGNER = "9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"
RUNTIME = Path("runtime").resolve()
OUTPUT = Path("results")
Image.MAX_IMAGE_PIXELS = 24_000_000


class Refused(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Refused(reason)


def fetch(params, host, image):
    url = params["url"]
    u = urlsplit(url)
    require(params["method"] == "GET" and len(url) <= 4096 and u.scheme == "https"
            and u.netloc == host and "\\" not in url and not u.fragment, "origin")
    require(re.fullmatch(r"[a-z0-9.-]+", host), "host")
    ip = socket.gethostbyname(host)
    require(ipaddress.ip_address(ip).is_global, "address")
    cap = 8_388_608 if image else 2_097_152
    p = subprocess.run(["curl", "-q", "--globoff", "--silent", "--noproxy", "*",
                        "--proto", "=https", "--max-time", "10", "--max-filesize", str(cap),
                        "--resolve", f"{host}:443:{ip}", "-A", "TSUGI-Reader-QA/1.0",
                        "-w", "\n%{http_code}\n%{content_type}", "--", url],
                       capture_output=True, timeout=12)
    require(not p.returncode, "transport")
    body, status, content = p.stdout.rsplit(b"\n", 2)
    require(status == b"200", "http-" + str(int(status)))
    mime = content.split(b";")[0].decode("ascii").strip().lower()
    require(bool(body) and len(body) <= cap, "size")
    require(mime in ({"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"} if image else
                     {"application/json", "text/html", "application/xhtml+xml", "text/plain", "application/xml", "text/xml"}), "type")
    return {"status": "200", "mime": mime, "bodyHex": body.hex()}


def survey(row):
    pkg, pin = row
    state = {"package": pkg, "passed": []}
    stage = "archive"
    try:
        require(pin["accepted"], "embedded-apk")
        require(re.fullmatch(r"https://github.com/keiyoushi/extensions/releases/download/[\w.-]+/[\w.-]+\.jar", pin["url"]), "asset")
        with tempfile.TemporaryDirectory() as tmp:
            jar = Path(tmp, "source.jar")
            subprocess.run(["curl", "-q", "-fsSL", "--proto", "=https", "--max-time", "30",
                            "--max-filesize", "8000000", "-o", str(jar), pin["url"]], check=True, stderr=subprocess.DEVNULL)
            require(hashlib.sha256(jar.read_bytes()).hexdigest() == pin["sha"], "changed")
            jar.chmod(0o444)
            state["passed"].append(stage)
            stage = "host"
            cmd = ["docker", "run", "--rm", "-i", "--network=none", "--read-only", "--cap-drop=ALL",
                   "--security-opt=no-new-privileges", "--user=65534:65534", "--pids-limit=96", "--memory=640m",
                   "--tmpfs=/tmp:rw,noexec,nosuid,size=64m,mode=1777", "--log-driver=none",
                   "-v", f"{RUNTIME}/host:/host:ro", "-v", f"{jar}:/source.jar:ro",
                   "eclipse-temurin:21-jre", "timeout", "90", "java", "-XX:+UseSerialGC", "-Xmx256m",
                   "-Xss512k", "-XX:TieredStopAtLevel=1", "-XX:-UsePerfData", "-Djava.awt.headless=true",
                   "-Duser.home=/tmp", "-cp", classpath, "com.mediumdev.scancore.host.desktop.MainKt", "--root", "/tmp/data"]
            with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
                seq = 0
                remaining = 14
                owner = {"pkg": pkg, "apk": "/source.jar", "signer": SIGNER}

                def send(frame):
                    child.stdin.write(json.dumps(frame).encode() + b"\n")
                    child.stdin.flush()

                def call(method, **params):
                    nonlocal seq, remaining
                    seq += 1
                    if method not in ("hello", "shutdown"):
                        params.update(owner)
                    send({"id": seq, "method": method, "params": params})
                    asks = 0
                    while True:
                        raw = child.stdout.readline(18_000_000)
                        require(raw.endswith(b"\n"), "closed")
                        msg = json.loads(raw)
                        if "ask" not in msg:
                            require(msg.get("id") == seq and "result" in msg, "extension")
                            require(asks or method in ("hello", "load", "shutdown"), "no-broker")
                            return msg["result"]
                        require(method not in ("hello", "load", "shutdown") and remaining > 0 and
                                msg["method"] == "tsugi-native-broker-v1", "request")
                        asks += 1
                        remaining -= 1
                        time.sleep(0.5)
                        reply = fetch(msg["params"], pin["host"], method in ("coverBytes", "pageBytes"))
                        send({"id": 0, "method": "answer", "params": {"ask": msg["ask"], "result": reply}})

                def image(method, **params):
                    result = call(method, **params)
                    with Image.open(io.BytesIO(bytes.fromhex(result["bodyHex"]))) as im:
                        require(0 < im.width * im.height <= 24_000_000, "dimensions")
                        im.load()

                try:
                    require(str(call("hello")["version"]) == "21", "version")
                    stage = "inventory"
                    rows = call("load")
                    require(sorted([r["id"], r["lang"]] for r in rows) == pin["inventory"], "mismatch")
                    pick = next(r for r in rows if r["id"] == pin["source"])
                    require(urlsplit(pick["baseUrl"]).hostname == pin["host"], "base")
                    owner["source"] = pin["source"]
                    state["passed"].append(stage)
                    stage = "catalogue"
                    require(not pin["adult"], "inventory-only")
                    items = call("popular", page=1)["items"]
                    require(items and items[0]["title"] and items[0]["url"], "empty")
                    state["passed"].append(stage)
                    book = items[0]
                    stage = "details"
                    detail = call("details", url=book["url"])
                    require(detail["title"], "empty")
                    state["passed"].append(stage)
                    stage = "chapters"
                    chapters = call("chapters", url=book["url"])
                    require(chapters and chapters[0]["name"], "empty")
                    state["passed"].append(stage)
                    stage = "pages"
                    pages = call("pages", url=chapters[0]["url"], name=chapters[0]["name"])
                    require(pages, "empty")
                    state["passed"].append(stage)
                    stage = "image"
                    page = {"slot": 0, "page": pages[0]}
                    if not pages[0].get("imageUrl"):
                        page["resolvedImageUrl"] = call("resolveImage", **page)["imageUrl"]
                    image("pageBytes", **page)
                    state["passed"].append(stage)
                    stage = "cover"
                    image("coverBytes", imageUrl=book.get("cover") or detail["cover"])
                    state["passed"].append(stage)
                    stage = "shutdown"
                    call("shutdown")
                finally:
                    child.stdin.close()
    except Exception as exc:
        state["stopped"] = stage
        state["reason"] = str(exc) if isinstance(exc, Refused) else type(exc).__name__
    OUTPUT.joinpath(pkg + ".json").write_text(json.dumps(state))
    print(pkg.split("extension.")[-1], state.get("stopped", "complete"), state.get("reason", ""), flush=True)
    return state


if __name__ == "__main__":
    pins = json.loads(Path(__file__).with_name("packages.json").read_bytes())
    classpath = ":".join("/" + f for f in json.loads((RUNTIME / "manifest.json").read_bytes())["classpath"])
    OUTPUT.mkdir()
    control = "eu.kanade.tachiyomi.extension.all.peppercarrot"
    first = survey((control, pins.pop(control)))
    require("inventory" in first["passed"], "control failed")
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        results = [first, *pool.map(survey, pins.items())]
    print(dict(collections.Counter(s for r in results for s in r["passed"])))

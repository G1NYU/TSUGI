"""Exercise the stock Suwayomi browser on an original local fixture; no real source accounts."""
import asyncio
import base64
import contextlib
import http.client
import http.server
import json
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import time

import websockets

runtime, data = map(Path, sys.argv[1:])
view_path = "/api/v1/webview"
password = secrets.token_hex(24)
credential = "Basic " + base64.b64encode(f"fixture:{password}".encode()).decode()
requested = threading.Event()


class SourcePage(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/manual-session":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(b'''<!doctype html><meta charset="utf-8"><title>TSUGI WebView fixture</title>
        <style>body{background:#292c35;color:#fff;font:32px sans-serif;padding:32px}</style>
        <span style="display:block;width:12px;height:12px;background:#ff836c;animation:proof .9s infinite alternate"></span><style>@keyframes proof{to{opacity:.55}}</style><h1>TSUGI WebView fixture</h1><p>Original, local source page.</p>''')
        requested.set()

    def log_message(self, *_):
        pass


def http_status(headers):
    with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=3)) as client:
        client.request("GET", view_path, headers=headers)
        response = client.getresponse()
        payload = response.read(256 * 1024)
        return response.status, payload


async def test_view(source_port):
    uri = f"ws://127.0.0.1:{port}{view_path}"
    async with websockets.connect(uri, additional_headers={"Authorization": credential}, open_timeout=35, max_size=8*1024*1024) as ws:
        await ws.send(json.dumps({"type": "ping"}))
        deadline = time.monotonic() + 35
        while time.monotonic() < deadline:
            reply = await asyncio.wait_for(ws.recv(), max(1, deadline - time.monotonic()))
            if isinstance(reply, str) and json.loads(reply).get("type") == "pong":
                break
        else:
            raise AssertionError("No response from the official viewer WebSocket")
        await ws.send(json.dumps({"type": "loadUrl", "url": f"http://127.0.0.1:{source_port}/manual-session", "width": 900, "height": 580}))
        until = time.monotonic() + 32
        fixture_title = False
        while time.monotonic() < until:
            out = await asyncio.wait_for(ws.recv(), max(1, until - time.monotonic()))
            if not isinstance(out, str):
                continue
            event = json.loads(out)
            if event.get("title") == "TSUGI WebView fixture":
                fixture_title = True
            elif event.get("type") == "render" and fixture_title and requested.is_set():
                # This exact version encodes PNG bytes as signed JSON integers.
                frame = bytes(value & 255 for value in event.get("image", []))
                if frame.startswith(b"\x89PNG\r\n\x1a\n"):
                    (data / "fixture-frame.png").write_bytes(frame)
                    print("PASS: official viewer connected, opened the local source, and produced its PNG frame.")
                    return
        raise AssertionError("Viewer did not paint the requested local fixture document")


with socket.socket() as reserve:
    reserve.bind(("127.0.0.1", 0))
    port = reserve.getsockname()[1]
(data / "server.conf").write_text(f'''server.ip = "127.0.0.1"
server.port = {port}
server.webUIEnabled = false
server.initialOpenInBrowserEnabled = false
server.systemTrayEnabled = false
server.kcefEnabled = true
server.flareSolverrEnabled = false
server.authMode = "basic_auth"
server.authUsername = "fixture"
server.authPassword = "{password}"
server.globalUpdateInterval = 0
''', encoding="utf-8")
with http.server.ThreadingHTTPServer(("127.0.0.1", 0), SourcePage) as page, (data / "engine-probe.log").open("w", encoding="utf-8") as log:
    fixture = threading.Thread(target=page.serve_forever, daemon=True)
    fixture.start()
    args = [runtime / "jre/bin/java.exe", "-Xmx768m", f"-Dsuwayomi.tachidesk.config.server.rootDir={data}", "-jar", runtime / "bin/Suwayomi-Server.jar"]
    with subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT) as reader:
        try:
            for i in range(65):
                if reader.poll() is not None:
                    raise RuntimeError("The Reader exited before WebView startup")
                try:
                    status, payload = http_status({"Authorization": credential})
                    if status == 200 and b"WebSocket" in payload:
                        break
                except OSError:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError("The authenticated viewer page did not start")
            assert http_status({})[0] != 200, "Viewer must remain private without the native credential"
            asyncio.run(test_view(page.server_port))
        finally:
            reader.terminate()
            try:
                reader.wait(6)
            except subprocess.TimeoutExpired:
                reader.kill()
            page.shutdown()

"""Exercise the stock Suwayomi browser on an original local fixture; no real source accounts."""
import asyncio
import base64
import contextlib
import http.client
import http.server
import json
import os
import shutil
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
chapter_session = secrets.token_hex(16)
chapter_reads = []


def varint(number):
    out = bytearray()
    while number > 127:
        out.append((number & 127) | 128)
        number >>= 7
    return bytes(out + bytearray([number]))


def value(number, content):
    if isinstance(content, int):
        return varint(number * 8) + varint(content)
    if isinstance(content, str):
        content = content.encode()
    return varint(number * 8 + 2) + varint(len(content)) + content


def index_fixture(source_port):
    origin = f"http://127.0.0.1:{source_port}"
    resources = value(1, "https://example.invalid/fixture.apk") + value(2, "https://example.invalid/fixture.png") + value(501, origin + "/org.tsugi.fixture-v1.6.1.jar")
    home = value(1, 12345) + value(2, "Tsugi Fixture") + value(3, "en")
    entry = value(1, "Tsugi Fixture") + value(2, "org.tsugi.fixture") + value(3, resources) + value(4, "1.6") + value(5, 1) + value(6, "1.6.1") + value(7, 1) + value(8, home)
    return value(1, "TSUGI WebView Fixture Store") + value(2, "TSUGI Fixture") + value(3, "0" * 64) + value(4, value(1, "https://example.invalid")) + value(101, value(1, entry))


class SourcePage(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path in {"/index.pb", "/org.tsugi.fixture-v1.6.1.jar"}:
            body = index_fixture(self.server.server_port) if self.path == "/index.pb" else (data / "tsugi-probe-only-v1.6.1.jar").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/fixture-chapters":
            signed_in = self.headers.get("Cookie", "") == "fixtureSession=" + chapter_session
            chapter_reads.append(signed_in)
            self.send_response(200 if signed_in else 401)
            self.end_headers()
            self.wfile.write(b"Fixture chapters" if signed_in else b"Open the fixture source first.")
            return
        if self.path != "/manual-session":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Set-Cookie", f"fixtureSession={chapter_session}; Path=/; HttpOnly; SameSite=Lax")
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


def graph(query, **variables):
    with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=12)) as client:
        data = json.dumps({"query": query, "variables": variables})
        client.request("POST", "/api/graphql", data, {"Authorization": credential, "Content-Type": "application/json"})
        response = client.getresponse()
        assert response.status == 200
        return json.load(response)


def install_local_fixture(source_port):
    root = Path(__file__).parent / "fixture"
    java = Path(os.environ["JAVA_HOME_21_X64"]) / "bin"
    classes = data / "source-probe-classes"
    classes.mkdir()
    source = (root / "FixtureSource.java").read_text(encoding="utf-8")
    source = source.replace("https://example.invalid", f"http://127.0.0.1:{source_port}")
    marker = "        SChapter chapter = SChapter.Companion.create();"
    assert source.count(marker) == 1
    source = source.replace(marker, """
        okhttp3.Request request = new okhttp3.Request.Builder().url(getBaseUrl() + "/fixture-chapters").build();
        try (okhttp3.Response response = getClient().newCall(request).execute()) {
            if (!response.isSuccessful()) return Observable.error(new IllegalStateException("Fixture session required"));
        } catch (java.io.IOException error) {
            return Observable.error(error);
        }
""" + marker)
    code = data / "FixtureSource.java"
    code.write_text(source, encoding="utf-8")
    subprocess.run([java / "javac.exe", "--release", "21", "-cp", runtime / "bin/Suwayomi-Server.jar", "-d", classes, code], check=True)
    shutil.copyfile(root / "AndroidManifest.xml", classes / "AndroidManifest.xml")
    subprocess.run([java / "jar.exe", "--create", "--file", data / "tsugi-probe-only-v1.6.1.jar", "-C", classes, "."], check=True)


def admit_fixture(source_port):
    origin = f"http://127.0.0.1:{source_port}"
    assert not graph("mutation Store($input:AddExtensionStoreInput!) { addExtensionStore(input:$input){ extensionStore { name } } }", input={"indexUrl":origin+"/index.pb"}).get("errors")
    assert not graph("mutation Refresh($input:FetchExtensionsInput!){fetchExtensions(input:$input){__typename}}", input={}).get("errors")
    payload = graph("mutation Install($input:UpdateExtensionInput!){updateExtension(input:$input){extension{pkgName isInstalled}}}", input={"id":"org.tsugi.fixture","patch":{"install":True}})
    assert payload.get("data", {}).get("updateExtension", {}).get("extension") == {"pkgName":"org.tsugi.fixture","isInstalled":True}, "Original local fixture was not admitted"


def test_shared_session(source_port):
    result = graph("mutation Browse($input:FetchSourceMangaInput!) { fetchSourceManga(input:$input){mangas{id title}} }", input={"source":"12345", "page":1,"type":"POPULAR"})
    assert not result.get("errors"), "Test extension catalog could not be opened"
    manga = result["data"]["fetchSourceManga"]["mangas"][0]
    query = "mutation Chapters($input:FetchMangaAndChaptersInput!){fetchMangaAndChapters(input:$input){chapters{name}}}"
    args = {"id": int(manga["id"]), "fetchManga": False, "fetchChapters": True}
    assert graph(query, input=args).get("errors") and chapter_reads == [False], "The same chapter request should reject an unsigned Reader session"
    asyncio.run(test_view(source_port))
    for i in range(10):
        result = graph(query, input=args)
        if not result.get("errors") and result.get("data", {}).get("fetchMangaAndChapters", {}).get("chapters") == [{"name": "Original chapter"}]:
            assert chapter_reads[-1], "Reader did not return fixture session to the same source"
            print("PASS: Reader's same chapter request now uses the normal session established by the source WebView.")
            return
        time.sleep(0.5)
    raise RuntimeError("The source WebView session was not transferred to the Reader extension")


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
    install_local_fixture(page.server_port)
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
            admit_fixture(page.server_port)
            test_shared_session(page.server_port)
        finally:
            reader.terminate()
            try:
                reader.wait(6)
            except subprocess.TimeoutExpired:
                reader.kill()
            page.shutdown()

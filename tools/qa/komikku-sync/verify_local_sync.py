#!/usr/bin/env python3
"""Exercise the pinned Reader sync services on fresh traffic and data at 127.0.0.1 only."""
from argparse import ArgumentParser
from base64 import b64encode
from contextlib import contextmanager, ExitStack
from hashlib import sha256
from http.cookiejar import CookieJar
from pathlib import Path
from subprocess import DEVNULL, Popen, TimeoutExpired
from tempfile import TemporaryDirectory
from urllib import error, request
import hmac
import json
import os
import re
import secrets
import shutil
import socket
import tarfile
import time
import zipfile

HERE = Path(__file__).resolve().parent
FIXTURE_DIR = HERE if (HERE / "prepare_fixture.py").is_file() else (
    HERE.parent / "tsugi-feedback-dec18-0601" / "komikku-sync-fixture")
import sys
sys.path.insert(0, str(FIXTURE_DIR))
from prepare_fixture import assert_wire, fields, wire

SYNC_DIGEST = "25776cdccb2048019c39c84e74e9a7af6b44463ec41f35acc1e6bc6476fa7dd3"
JAR_DIGEST = "dd05d523cc785b7acf90c9feac0bc84c53d5fb3af5ab2a33653646e2076e5217"
BODY_MAX = 2 * 1024 * 1024
CHECKSUM_SIZE_LIMIT = 250 * 1024 * 1024


def need(condition, message):
    if not condition:
        raise ValueError(message)


def verify_digest(path, expected):
    need(path.is_file() and path.stat().st_size <= CHECKSUM_SIZE_LIMIT, "missing or oversize release file")
    digest = sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    need(hmac.compare_digest(digest.hexdigest(), expected), "release SHA-256 does not match publisher metadata")


def extract_sync_binary(archive, target):
    verify_digest(archive, SYNC_DIGEST)
    with tarfile.open(archive, "r:gz") as bundle:
        picks = [m for m in bundle.getmembers() if Path(m.name).name.lower() == "syncyomi" and m.isfile()]
        need(len(picks) == 1 and 0 < picks[0].size <= 80 * 1024 * 1024, "unexpected release binary")
        with bundle.extractfile(picks[0]) as source, target.open("xb") as output:
            need(source.read(4) == b"\x7fELF", "pinned SyncYomi executable is not ELF")
            output.write(b"\x7fELF")
            shutil.copyfileobj(source, output, length=1024 * 1024)
    target.chmod(0o700)


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Local:
    def __init__(self, port, cookie=False):
        need(type(port) is int and 1024 <= port <= 65535, "invalid isolated port")
        self.base = f"http://127.0.0.1:{port}"
        handlers = [request.ProxyHandler({}), NoRedirect()]
        if cookie:
            handlers.append(request.HTTPCookieProcessor(CookieJar()))
        self.opener = request.build_opener(*handlers)

    def send(self, method, path, body=None, headers=None, status=(200,)):
        # No proxy, redirects, file URLs or caller-controlled remote destination.
        need(re.fullmatch(r"/[A-Za-z0-9._/-]+", path) is not None
             and not path.startswith("//") and ".." not in path, "rejected request path")
        req = request.Request(self.base+path, data=body, headers=headers or {}, method=method)
        try:
            resp = self.opener.open(req, timeout=6)
        except error.HTTPError as ex:
            resp = ex
        with resp:
            need(resp.status in status, f"{method} {path}: unexpected HTTP {resp.status}")
            content = resp.read(BODY_MAX+1)
            need(len(content) <= BODY_MAX, "response exceeds fixture limit")
            return resp.status, resp.headers, content

    def json(self, method, path, payload, headers=None, status=(200,)):
        opts = {"Content-Type": "application/json", **(headers or {})}
        _, _, body = self.send(method, path, json.dumps(payload).encode() if payload is not None else None,
                               opts, status)
        return json.loads(body) if body else {}


def get_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def ready(child, request_once, duration=35):
    deadline = time.monotonic() + duration
    while time.monotonic() < deadline:
        need(child.poll() is None, "pinned process stopped before authentic readiness")
        try:
            return request_once()
        except (OSError, ValueError):
            time.sleep(.25)
    raise ValueError("pinned process did not become ready")


@contextmanager
def process(command, directory):
    # No inherited application login, proxy configuration, shell startup, or repo token.
    env = {"HOME": str(directory), "TMPDIR": str(directory),
           "XDG_DATA_HOME": str(directory/"xdg-data"), "XDG_CONFIG_HOME": str(directory/"xdg-config"),
           "XDG_CACHE_HOME": str(directory/"xdg-cache"), "PATH": os.defpath, "LANG": "C.UTF-8"}
    child = Popen(command, cwd=directory, env=env, stdin=DEVNULL, stdout=DEVNULL, stderr=DEVNULL)
    try:
        yield child
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=6)
            except TimeoutExpired:
                child.kill()
                child.wait(timeout=6)


class SyncYomi:
    endpoint = "/api/sync/content"

    def __init__(self, port):
        self.api = Local(port)
        self.admin = Local(port, cookie=True)

    def provision(self):
        creds = {"username": "fixture-" + secrets.token_hex(4), "password": secrets.token_hex(24)}
        self.admin.json("POST", "/api/auth/onboard", creds, status=(200, 201, 204))
        self.admin.json("POST", "/api/auth/login", creds, status=(200, 204))
        data = self.admin.json("POST", "/api/keys", {"name":"reader-fixture", "scopes":[]}, status=(200, 201))
        key = data.get("key")
        need(isinstance(key, str) and 8 <= len(key) <= 256, "upstream API did not issue a disposable key")
        self.headers = {"X-API-Token": key}

    def capabilities(self):
        result = self.api.json("GET", "/api/sync/v2/capabilities", None, self.headers)
        need(isinstance(result, dict) and result, "v2 capability response was empty")

    def get(self, status=(200,), etag=None):
        headers = self.headers | ({"If-None-Match": etag} if etag else {})
        _, response, data = self.api.send("GET", self.endpoint, None, headers, status)
        return response.get("ETag"), data

    def put(self, payload, status=(200,), etag=None, invalid_key=False):
        headers = self.headers | {"Content-Type":"application/octet-stream"}
        if etag is not None:
            headers["If-Match"] = etag
        if invalid_key:
            headers["X-API-Token"] = "invalid-fixture-key"
        _, response, _ = self.api.send("PUT", self.endpoint, payload, headers, status)
        return response.get("ETag")


def readback(data, oracle, page):
    """Check exact legacy progress against returned bytes, allowing upstream-added real metadata."""
    expect = (oracle["sourceId"], oracle["mangaUrl"].encode())
    candidates = [(v,dict(fields(v))) for n,v in fields(data) if n==1 and isinstance(v,bytes)]
    selected = [v for v,m in candidates if (m.get(1,0),m.get(2))==expect]
    need(len(selected) == 1, "wrong or ambiguous source/title identity")
    # Keep repeated chapter items as repeated until uniqueness is checked.
    chapters = [dict(fields(v)) for n,v in fields(selected[0]) if n==16 and isinstance(v, bytes)]
    chapter = [c for c in chapters if c.get(1)==oracle["chapterUrl"].encode()]
    need(len(chapter) == 1, "wrong or ambiguous chapter identity")
    need(chapter[0].get(6,0)==page-1 and not chapter[0].get(4,0), "wrong local page index or reading state")
    return page


def test_v1(sync, oracle, time_ms):
    sync.capabilities()
    sync.get((404,))  # This is enforced by the real HTTP client, regardless of error body.
    args = (oracle["sourceId"], oracle["mangaUrl"], oracle["chapterUrl"])
    first = wire(*args, 7, 100, time_ms)
    assert_wire(first, oracle | {"expectedIndex":7,"expectedPage":8,"version":100})
    tag1 = sync.put(first)
    need(tag1 and tag1.startswith("uuid="), "missing initial strong version token")
    etag, current = sync.get()
    need(etag == tag1 and current == first and readback(current,oracle,8)==8,"v1 raw echo changed")
    _, blank = sync.get((304,),etag)
    need(blank == b"", "unchanged response had a body")
    forged = wire(*args, 10, 102, time_ms+2)
    sync.put(forged,(401,403),tag1,invalid_key=True)
    tag2 = sync.put(wire(*args,7,101,time_ms+1),etag=tag1)
    need(tag2 and tag2!=tag1, "updated state did not get a fresh version token")
    sync.put(forged,(412,),tag1)
    got, content = sync.get()
    need(got==tag2 and readback(content,oracle,8)==8,"rejected write modified canonical progress")


ABOUT = "query { aboutServer { version } }"
SOURCES = "query { sources(first: 100) { nodes { id name lang } } }"
STATUS = "query { lastSyncStatus { state startDate endDate } }"
QUERY = """
query Fixture($url: String!) {
 mangas(condition:{sourceId:"0",url:$url}, first:2) {
  totalCount nodes { id sourceId url inLibrary
  chapters{totalCount nodes{id mangaId url isRead lastPageRead pageCount}} }
 }
}
"""


class Reader:
    def __init__(self, port, user, password):
        self.api = Local(port)
        bearer = b64encode((user+":"+password).encode()).decode("ascii")
        self.headers = {"Authorization":"Basic "+bearer}
        wrong = b64encode((user+":"+secrets.token_hex(24)).encode()).decode("ascii")
        self.bad_headers = {"Authorization":"Basic "+wrong}

    def gql(self, query, variables=None, auth=True):
        status=self.api.json("POST","/api/graphql",{"query":query,"variables":variables or {}},
                            self.headers if auth else {})
        need(isinstance(status,dict) and not status.get("errors") and isinstance(status.get("data"),dict),
             "pinned GraphQL operation rejected")
        return status["data"]

    def verify_authentication(self):
        # Match TSUGI native broker's pinned ReadClient::verify_authentication:
        # only denials 401/404 with a Basic challenge and no data are valid.
        # Neither an ordinary route 404 nor a successful request is a denial.
        payload=json.dumps({"query":SOURCES,"variables":{}}).encode()
        for auth in ({}, self.bad_headers):
            status, headers, body=self.api.send("POST","/api/graphql",payload,
                                               {"Content-Type":"application/json",**auth},(401,404))
            challenge=(headers.get("WWW-Authenticate") or "").split()
            need(status in (401,404) and challenge and challenge[0].lower()=="basic",
                 "protected Sources denial lacked the pinned Basic auth challenge")
            if body.lstrip().startswith(b"{"):
                result=json.loads(body)
                need(isinstance(result,dict) and result.get("data") is None,
                     "protected Sources denial returned GraphQL data")
        sources=self.gql(SOURCES)
        need(isinstance((sources.get("sources") or {}).get("nodes"),list),
             "authenticated Sources response did not contain nodes")

    def seed(self, oracle):
        records=self.gql("""mutation {fetchSourceManga(input:{source:"0",type:POPULAR,page:1})
           {mangas{id sourceId url}}}""")["fetchSourceManga"]["mangas"]
        need(len(records)==1 and (str(records[0]["sourceId"]),records[0]["url"])==("0",oracle["mangaUrl"]),
             "server did not generate fixture local title identity")
        manga_id=records[0]["id"]
        self.gql("""mutation($id:Int!) {updateManga(input:{id:$id,patch:{inLibrary:true}})
                 {manga{id inLibrary}}}""",{"id":manga_id})
        chapter=self.gql("""mutation($id:Int!) {fetchMangaAndChapters(input:{id:$id,fetchManga:true,
          fetchChapters:true}){chapters{id url}}}""",{"id":manga_id})["fetchMangaAndChapters"]["chapters"]
        need(len(chapter)==1 and chapter[0]["url"]==oracle["chapterUrl"],"server did not generate fixture chapter identity")
        self.pages(chapter[0]["id"],oracle)
        self.page(oracle,1)
        return chapter[0]["id"]

    def pages(self, chapter_id, oracle):
        query="""mutation($id:Int!) {fetchChapterPages(input:{chapterId:$id}) {pages chapter{pageCount}}}"""
        result=self.gql(query,{"id":chapter_id})["fetchChapterPages"]
        paths=result["pages"]
        need(len(paths)==result["chapter"]["pageCount"]==oracle["pageCount"],"fixture chapter did not render all twelve pages")
        _,_,image=self.api.send("GET",paths[7],None,self.headers)
        need(sha256(image).hexdigest()==oracle["visiblePageSha256"],"page 8 was not the actual numbered fixture image")

    def page(self, oracle, page):
        titles=self.gql(QUERY,{"url":oracle["mangaUrl"]})["mangas"]
        need(titles["totalCount"]==len(titles["nodes"])==1,"wrong or ambiguous server title")
        title=titles["nodes"][0]
        need((str(title["sourceId"]),title["url"])==("0",oracle["mangaUrl"]) and title["inLibrary"],
             "wrong server source or title")
        chapters=title["chapters"]
        need(chapters["totalCount"]==len(chapters["nodes"])==1,"wrong or ambiguous server chapter")
        row=chapters["nodes"][0]
        need((row["url"],row["pageCount"],row["isRead"],row["lastPageRead"])
             == (oracle["chapterUrl"],12,False,page-1),"server did not persist exact unread page")
        return row

    def set_sync(self,sync):
        # setSettings uses a generated schema; inspect the actual input type before writing.
        ops=self.gql("""query {__schema{mutationType{fields{name args{name type{name kind}}}}}
             config:__type(name:"SetSettingsInput"){inputFields{name type{name ofType{name}}}}}""")
        need("startSync" in {row["name"] for row in ops["__schema"]["mutationType"]["fields"]},
             "pinned schema is missing startSync")
        entries=[f for f in ops["config"]["inputFields"] if f["name"]=="settings"]
        need(len(entries)==1,"pinned schema is missing settings input")
        type_name=entries[0]["type"]["name"] or (entries[0]["type"]["ofType"] or {}).get("name")
        fields_it=self.gql("""query($kind:String!){__type(name:$kind){inputFields{name}}}""",
                           {"kind":type_name})["__type"]["inputFields"]
        allowed={"syncYomiEnabled":True,"syncYomiHost":sync.api.base,"syncYomiApiKey":sync.headers["X-API-Token"],
                 "syncDataManga":True,"syncDataChapters":True,"syncDataHistory":True,
                 "syncDataTracking":False,"syncDataCategories":False}
        need(set(allowed) <= {f["name"] for f in fields_it},"unexpected pinned sync settings schema")
        self.gql("""mutation($input:SetSettingsInput!){setSettings(input:$input){settings{syncYomiEnabled}}}""",
                 {"input":{"settings":allowed}})

    def run_sync(self):
        before=self.gql(STATUS)["lastSyncStatus"]
        old=int(before["startDate"]) if before else -1
        identifier=secrets.token_hex(8)
        start=self.gql("""mutation($input:StartSyncInput!){startSync(input:$input){clientMutationId result}}""",
                       {"input":{"clientMutationId":identifier}})["startSync"]
        need(start=={"clientMutationId":identifier,"result":"SUCCESS"},"sync was not accepted")
        deadline=time.monotonic()+25
        while time.monotonic()<deadline:
            outcome=self.gql(STATUS)["lastSyncStatus"]
            if outcome and int(outcome["startDate"])>old and outcome["state"] in ("SUCCESS","ERROR"):
                need(outcome["state"]=="SUCCESS" and outcome["endDate"] is not None,"sync terminated with error")
                return
            time.sleep(.2)
        raise ValueError("new sync job did not finish in time")


def verify_inputs(fixture):
    oracle=json.loads((fixture/"oracle.json").read_text())
    archives=list(fixture.glob("*.cbz"))
    need(len(archives)==1 and archives[0].stat().st_size<16384,"fixture must be the small original test archive")
    need(sha256(archives[0].read_bytes()).hexdigest()==oracle["archiveSha256"],"archive identity changed")
    need(oracle["sourceId"]==0 and oracle["mangaUrl"]=="tsugi-cbz-"+oracle["archiveSha256"]
         and oracle["chapterUrl"]==oracle["mangaUrl"]+"/Chapter 1"
         and oracle["expectedIndex"]==7 and oracle["expectedPage"]==8 and oracle["pageCount"]==12,
         "unexpected fixture identity")
    need(re.fullmatch("[a-f0-9]{64}",oracle["archiveSha256"]) is not None,"malformed fixture hash")
    with zipfile.ZipFile(archives[0]) as archive:
        need(archive.namelist()==[f"{i:02}.png" for i in range(1,13)] and archive.testzip() is None
             and all(0 < item.file_size <= 16384 for item in archive.infolist()),"wrong chapter archive geometry")
        need(sha256(archive.read("08.png")).hexdigest()==oracle["visiblePageSha256"],"fixture page 8 changed")
    return oracle,archives[0]


def seed_reader_chapter(archive, target):
    target.mkdir(mode=0o700)
    with zipfile.ZipFile(archive) as source:
        for n in range(1,13):
            name=f"{n:02}.png"
            entry=source.getinfo(name)
            need(entry.file_size<=16384,"fixture page exceeds size limit")
            with (target/name).open("xb") as destination:
                destination.write(source.read(entry))


def run(args):
    # Invoke on a disposable machine/network with outbound network denied and loopback permitted.
    oracle,archive=verify_inputs(args.fixture.resolve())
    if args.suwayomi_jar:
        verify_digest(args.suwayomi_jar, JAR_DIGEST)
    with TemporaryDirectory(prefix="tsugi-komikku-isolated-") as tmp, ExitStack() as children:
        base=Path(tmp)
        port=get_port()
        sync=SyncYomi(port)
        extract_sync_binary(args.syncyomi_archive,base/"syncyomi")
        data=base/"sync-data"
        data.mkdir(mode=0o700)
        conf=data/"config.toml"
        conf.write_text(f'host = "127.0.0.1"\nport = {port}\nlogLevel = "ERROR"\nsessionSecret = "{secrets.token_hex(24)}"\n'
                        'checkForUpdates = false\ndatabaseType = "sqlite"\n',encoding="utf-8")
        conf.chmod(0o600)
        child=children.enter_context(process([str(base/"syncyomi"),"--config",str(data)],base))
        ready(child,lambda: sync.api.send("GET","/api/healthz/liveness"))
        sync.provision()
        test_v1(sync,oracle,time.time_ns()//1_000_000)
        print("PASS: official SyncYomi 1.9.1 v1 push/pull page 8, conditional reads, authenticated/stale write isolation")
        if not args.suwayomi_jar:
            return
        user,password="fixture",secrets.token_hex(24)
        root=base/"reader-data"
        comic=root/"local"/oracle["mangaUrl"]
        comic.mkdir(parents=True,mode=0o700)
        # TSUGI expands the CBZ. A stored .cbz suffix would alter the chapter URL.
        seed_reader_chapter(archive,comic/"Chapter 1")
        (comic/"details.json").write_text(json.dumps({"title":"TSUGI Sync Fixture"}),encoding="utf-8")
        p2=get_port()
        reader=Reader(p2,user,password)
        java=shutil.which("java")
        need(java is not None,"install a verified Java 21+ executable before the disposable run")
        prefix="suwayomi.tachidesk.config.server."
        config={"ip":"127.0.0.1","port":p2,"authMode":"BASIC_AUTH","authUsername":user,
                "authPassword":password,"webUIEnabled":False,"initialOpenInBrowserEnabled":False,"kcefEnabled":False,
                "extensionStores":[]}
        # Avoid putting generated credentials in command-line process listings.
        config_path=root/"server.conf"
        config_path.write_text('server {\n'+''.join(f'  {k} = {json.dumps(v)}\n' for k,v in config.items())+'}\n',encoding="utf-8")
        config_path.chmod(0o600)
        vm=[java,f"-D{prefix}rootDir={root}",f"-D{prefix}ip=127.0.0.1",f"-D{prefix}port={p2}",
            f"-Djava.io.tmpdir={base}",f"-Duser.home={base}","-Djava.awt.headless=true",
            "-jar",str(args.suwayomi_jar.resolve())]
        child=children.enter_context(process(vm,base))
        version=ready(child,lambda: reader.gql(ABOUT),duration=45)
        need(version["aboutServer"]["version"].lstrip("v")=="2.4.2373","unexpected runtime version")
        reader.verify_authentication()
        print("PASS: official Suwayomi 2.4.2373 exact authenticated GraphQL and rejected missing/wrong Basic auth")
        chapter_id=reader.seed(oracle)
        reader.set_sync(sync)
        reader.run_sync()
        reader.page(oracle,8)
        reader.pages(chapter_id,oracle)
        print("PASS: official pinned Suwayomi persisted index 7 and served the original image 08")
        reader.gql("""mutation($id:Int!){updateChapter(input:{id:$id,patch:{lastPageRead:9}})
                    {chapter{id lastPageRead}}}""",{"id":chapter_id})
        reader.page(oracle,10)
        reader.run_sync()
        _,raw=sync.get()
        readback(raw,oracle,10)
        print("PASS: official pinned Suwayomi update and sync pushed index 9 to authenticated v1 readback")


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--fixture",required=True,type=Path)
    parser.add_argument("--syncyomi-archive",required=True,type=Path)
    parser.add_argument("--suwayomi-jar",type=Path)
    parser.add_argument("--disposable-loopback",action="store_true",required=True,
                        help="Confirm a disposable environment with outbound network blocked and loopback allowed.")
    args=parser.parse_args()
    try:
        run(args)
    except (OSError,ValueError,TypeError,KeyError,AssertionError,tarfile.TarError) as ex:
        # Diagnostic messages are fixed-stage information; don't show URL/command/header dumps.
        if isinstance(ex,ValueError) and type(ex) is ValueError and not isinstance(ex,json.JSONDecodeError):
            print("FAIL:",str(ex))
        else:
            print("FAIL: fixture/runtime step failed:",type(ex).__name__)
        raise SystemExit(1)


if __name__=="__main__":
    main()

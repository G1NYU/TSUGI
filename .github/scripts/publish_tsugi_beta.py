"""Publish only the verified TSUGI 0.9 Beta 1, never a stable release."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.request import ProxyHandler, Request, build_opener
from zipfile import ZipFile

from discord_release import NoRedirect, Refused, read_json, require, webhook_endpoint

REPO = "G1NYU/TSUGI"
API = f"repos/{REPO}"
PUBLIC = f"https://github.com/{REPO}"
TAG = "v0.9.0-beta.1"
BRANCH = f"release-preparation/{TAG}"
SOURCE = "d1d368cb084d233f96e4aa3d53059505a1c0c2f5"
SOURCE_RUN, SOURCE_ATTEMPT = "49243693765", "1"
PORTABLE = "42b608c2a36ed98ad869a365c5f47446dcbd562794d7aa86dc81595498116610"
PACKAGE_WORKFLOW = f".github/workflows/tsugi-package-{TAG}.yml"
INST = "Tsugi-windows-x64-setup.exe"
CHECK = "SHA256SUMS.txt"
INFO = "INSTALLER-INFO.json"
GRID = "tsugi-0.9-beta-1-screenshots.jpg"
GRID_HASH = "f1b1679c08e3acf4fef63960543393889c60450c281996f6d91d2de90bb10f3a"
NOTES = Path(f"docs/releases/{TAG}.md")
MANIFEST = Path(f".github/tsugi-publish-{TAG}.json")
PATH = f"/releases/tag/{TAG}"
ASSET_BASE = f"{PUBLIC}/releases/download/{TAG}/"
OWNER_ASSETS = (INST, CHECK, GRID)


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def gh(*args, json_body=None, raw=None):
    cmd = ["gh", "api", *args]
    if json_body is not None:
        cmd.extend(["--input", "-"])
    data = json.dumps(json_body).encode() if json_body is not None else None
    if raw is not None:
        with raw.open("wb") as target:
            subprocess.run(cmd, check=True, input=data, stdout=target)
        return None
    return json.loads(subprocess.check_output(cmd, input=data))


def manifest(value):
    keys = {"packaging_commit", "packaging_run_id", "packaging_run_attempt", "artifact_id", "archive_sha256", "installer_sha256"}
    require(isinstance(value, dict) and set(value) == keys, "Publication manifest has unexpected fields.")
    for key in ("packaging_run_id", "packaging_run_attempt", "artifact_id"):
        require(isinstance(value[key], str) and re.fullmatch(r"[1-9][0-9]{0,19}", value[key]), "Invalid numeric publication identity.")
    for key in ("packaging_commit", "archive_sha256", "installer_sha256"):
        length = 40 if key == "packaging_commit" else 64
        require(isinstance(value[key], str) and re.fullmatch(f"[a-f0-9]{{{length}}}", value[key]), "Invalid publication digest.")
    return value


def verify_run(spec, run, artifact, jobs):
    require(str(run.get("id")) == spec["packaging_run_id"] and
            str(run.get("run_attempt")) == spec["packaging_run_attempt"] and
            run.get("head_sha") == spec["packaging_commit"] and run.get("head_branch") == BRANCH and
            run.get("path") == PACKAGE_WORKFLOW and run.get("event") == "push" and
            run.get("status") == "completed" and run.get("conclusion") == "success",
            "The exact beta packaging run was not successful.")
    require(isinstance(jobs, list) and jobs and all(j.get("conclusion") == "success" for j in jobs),
            "A beta packaging job did not pass.")
    steps = {step["name"] for job in jobs for step in (job.get("steps") or []) if step.get("conclusion") == "success"}
    required = {
        "Verify the exact approved candidate and archive",
        "Build correctly versioned Beta 1 setup from the accepted app bytes",
        "Verify per-user clean install, stable upgrade and uninstall",
        "Verify all-users clean install, stable upgrade, Reader preparation and uninstall",
        "Verify downloadable Beta 1 setup and both provenance identities",
    }
    require(required <= steps, "Required beta packaging, upgrade or downloaded-EXE tests are missing.")
    owner = artifact.get("workflow_run") or {}
    require(str(artifact.get("id")) == spec["artifact_id"] and artifact.get("expired") is False and
            artifact.get("name") == "Tsugi-Windows-x64-Beta-Setup" and
            artifact.get("digest") == "sha256:" + spec["archive_sha256"] and
            str(owner.get("id")) == spec["packaging_run_id"] and owner.get("head_sha") == spec["packaging_commit"] and
            owner.get("head_branch") == BRANCH, "Artifact does not belong to the exact approved beta package run.")


def verify_setup(spec, archive, destination):
    require(digest(archive) == spec["archive_sha256"], "Setup ZIP hash mismatch.")
    with ZipFile(archive) as z:
        names = z.namelist()
        require(len(names) == 3 and set(names) == {INST, CHECK, INFO}, "Unexpected setup ZIP contents.")
        require(z.getinfo(INFO).file_size <= 4096 and z.getinfo(CHECK).file_size <= 256, "Setup metadata is oversized.")
        z.extractall(destination, [INST, CHECK, INFO])
    meta = json.loads((destination / INFO).read_text(encoding="utf-8-sig"))
    expected = dict(repository=REPO, commit=SOURCE, run_id=SOURCE_RUN, run_attempt=SOURCE_ATTEMPT,
                    tag=TAG, architecture="windows-x64", portable_payload_sha256=PORTABLE,
                    installer_sha256=spec["installer_sha256"],
                    windows_version="0.9.0", display_version="0.9.0-beta.1",
                    **{k: spec[k] for k in ("packaging_commit", "packaging_run_id", "packaging_run_attempt")})
    require(meta == expected, "The setup metadata does not identify this approved beta.")
    with (destination / INST).open("rb") as f:
        require(f.read(2) == b"MZ", "The setup file is not a Windows EXE.")
    require(digest(destination / INST) == spec["installer_sha256"], "Setup EXE hash mismatch.")
    require((destination / CHECK).read_text().strip() == f'{spec["installer_sha256"]}  {INST}', "Setup checksum sidecar mismatch.")


def verify_release(release, notes, digests, draft=None, complete=True):
    require(release.get("tag_name") == TAG and release.get("target_commitish") == SOURCE and
            release.get("prerelease") is True and type(release.get("draft")) is bool and
            (draft is None or release["draft"] is draft) and release.get("body") == notes and
            (release["draft"] or release.get("html_url") == PUBLIC + PATH),
            "The release identity or notes are not the approved beta.")
    assets = release.get("assets")
    require(isinstance(assets, list), "Release asset list is unavailable.")
    actual = {}
    for asset in assets:
        name = asset.get("name")
        require(name in digests and name not in actual and asset.get("state") == "uploaded" and
                type(asset.get("size")) is int and asset["size"] > 0 and
                asset.get("digest") == "sha256:" + digests[name] and
                (release["draft"] or asset.get("browser_download_url") == ASSET_BASE + name),
                "Release contains a wrong, duplicate or unverified asset.")
        actual[name] = asset
    require(not complete or set(actual) == set(digests), "Required beta release assets are missing.")
    return actual


def assert_target(allow_missing_tag):
    ref = gh(f"{API}/git/ref/heads/release-target/{TAG}")
    target = ref.get("object") or {}
    require(ref.get("ref") == f"refs/heads/release-target/{TAG}" and
            target.get("type") == "commit" and target.get("sha") == SOURCE,
            "The beta target branch changed; refusing publication.")
    rows = gh(f"{API}/git/matching-refs/tags/{TAG}")
    exact = [x for x in rows if x.get("ref") == f"refs/tags/{TAG}"]
    require((allow_missing_tag and not exact) or
            (len(exact) == 1 and exact[0].get("object", {}).get("type") == "commit" and
             exact[0]["object"].get("sha") == SOURCE), "The beta tag points at a different source tree.")


def package_evidence(spec, in_dir):
    rid, attempt, aid = (spec[k] for k in ("packaging_run_id", "packaging_run_attempt", "artifact_id"))
    run = gh(f"{API}/actions/runs/{rid}")
    artifact = gh(f"{API}/actions/artifacts/{aid}")
    jobs = gh(f"{API}/actions/runs/{rid}/attempts/{attempt}/jobs?per_page=100").get("jobs")
    verify_run(spec, run, artifact, jobs)
    archive = in_dir.parent / "beta-setup.zip"
    gh(f"{API}/actions/artifacts/{aid}/zip", raw=archive)
    verify_setup(spec, archive, in_dir)


def prepared_files(spec, in_dir):
    package_evidence(spec, in_dir)
    grid = Path("docs/releases") / GRID
    require(digest(grid) == GRID_HASH, "The approved release grid does not match.")
    (in_dir / GRID).write_bytes(grid.read_bytes())
    return {name: digest(in_dir / name) for name in OWNER_ASSETS}


def find_release():
    release_pages = gh("--paginate", "--slurp", f"{API}/releases?per_page=100")
    previous = [row for page in release_pages for row in page if row.get("tag_name") == TAG]
    require(len(previous) <= 1, "The beta release is ambiguous.")
    return previous[0] if previous else None


def wait_for(predicate):
    for attempt in range(10):
        try:
            return predicate()
        except Refused:
            if attempt == 9:
                raise
            time.sleep(3)


def publish():
    spec = manifest(json.loads(MANIFEST.read_text()))
    in_dir = Path("verified-beta")
    digests = prepared_files(spec, in_dir)
    notes = NOTES.read_text(encoding="utf-8")
    stable_before = gh(f"{API}/releases/latest")
    require(stable_before.get("prerelease") is False and stable_before.get("draft") is False and
            stable_before.get("tag_name") != TAG and stable_before.get("id"), "Could not verify the stable release.")
    assert_target(True)
    release = find_release()
    if release is None:
        release = gh("--method", "POST", f"{API}/releases", json_body=dict(
            tag_name=TAG, target_commitish=SOURCE, name="TSUGI 0.9 Beta 1", body=notes,
            draft=True, prerelease=True, make_latest="false",
        ))
    require(type(release.get("id")) is int, "Unrecognized beta release ID.")
    release_api = f'{API}/releases/{release["id"]}'
    is_new = release.get("draft") is True
    existing = verify_release(release, notes, digests, complete=not is_new)
    if is_new:
        uploader = f"https://uploads.github.com/{release_api}/assets"
        require(release.get("upload_url") == uploader + "{?name,label}", "The release upload destination did not match.")
        for name, hexdigest in digests.items():
            if name in existing:
                continue
            mime = {INST: "application/octet-stream", CHECK: "text/plain", GRID: "image/jpeg"}[name]
            uploaded = gh("--method", "POST", "-H", f"Content-Type: {mime}", "--input", str(in_dir / name),
                          f"{uploader}?name={name}")
            require(uploaded.get("name") == name and uploaded.get("digest") == "sha256:" + hexdigest and
                    uploaded.get("state") == "uploaded", "GitHub did not confirm the uploaded asset.")
        wait_for(lambda: verify_release(gh(release_api), notes, digests, draft=True))
        assert_target(True)
        gh("--method", "PATCH", release_api, json_body=dict(draft=False, prerelease=True, make_latest="false"))
    wait_for(lambda: verify_release(gh(release_api), notes, digests, draft=False))
    wait_for(lambda: assert_target(False))
    stable_after = gh(f"{API}/releases/latest")
    require(stable_after.get("id") == stable_before["id"] and stable_after.get("tag_name") != TAG,
            "The stable download changed during publication; inspect both releases.")
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        print(f"published_now={str(is_new).lower()}", file=out)
    print(f"PASS: published and verified beta {PUBLIC + PATH}; stable remains {stable_after['tag_name']}.")


def discord_payload():
    return dict(username="TSUGI", allowed_mentions={"parse": [], "users": [], "roles": [], "replied_user": False},
                embeds=[dict(title="TSUGI 0.9 Beta 1", url=PUBLIC + PATH, color=0xF17960,
                             description="Music Discover and Anime Music have been rebuilt, Reader now has offline Pocket voices, and TSUGI has a new Windows icon.\n\n"
                                         f"[Download Windows x64]({ASSET_BASE}{INST}) · [Full release notes]({PUBLIC + PATH})\n\n"
                                         "This is a beta, separate from the stable release. Thanks to everyone who tested and sent screenshots.",
                             image={"url": ASSET_BASE + GRID})])


def announce():
    secret = os.environ.get("TSUGI_DISCORD_RELEASE_WEBHOOK", "")
    require(bool(secret), "The configured Discord release webhook is unavailable.")
    endpoint, hook_id = webhook_endpoint(secret)
    spec = manifest(json.loads(MANIFEST.read_text()))
    assert_target(False)
    release = gh(f"{API}/releases/tags/{TAG}")
    require(bool(release.get("published_at")), "The beta release is not public.")
    notes = NOTES.read_text(encoding="utf-8")
    checks = hashlib.sha256(f'{spec["installer_sha256"]}  {INST}\n'.encode()).hexdigest()
    checks_crlf = hashlib.sha256(f'{spec["installer_sha256"]}  {INST}\r\n'.encode()).hexdigest()
    actual = next((a["digest"] for a in release.get("assets", []) if a.get("name") == CHECK), "")
    require(actual in {"sha256:" + checks, "sha256:" + checks_crlf}, "The beta checksum asset does not match.")
    verify_release(release, notes, {INST: spec["installer_sha256"], CHECK: actual[7:], GRID: GRID_HASH}, draft=False)
    opener = build_opener(ProxyHandler({}), NoRedirect())
    try:
        # Never retry this POST automatically; uncertain delivery may already be visible.
        message = read_json(opener, Request(endpoint, method="POST",
            data=json.dumps(discord_payload()).encode(), headers={"Content-Type": "application/json",
            "User-Agent": "TSUGI-release-announcement"}))
    except Exception:
        raise Refused("Discord delivery failed or is uncertain; inspect the channel before trying again.") from None
    require(message.get("webhook_id") == hook_id and all(
        isinstance(message.get(k), str) and re.fullmatch(r"[0-9]{17,20}", message[k]) for k in ("id", "channel_id")),
        "Discord did not confirm the announcement identity.")
    print(f'PASS: Discord confirmed announcement in channel {message["channel_id"]}, message {message["id"]}.')


if __name__ == "__main__":
    try:
        require(os.environ.get("GITHUB_REPOSITORY") == REPO and os.environ.get("GITHUB_REF") == f"refs/heads/{BRANCH}",
                "Wrong repository or branch for TSUGI beta publication.")
        require(len(sys.argv) == 2 and sys.argv[1] in {"publish", "announce"}, "Unknown phase.")
        if sys.argv[1] == "publish":
            publish()
        else:
            announce()
    except Refused as exc:
        sys.exit(str(exc))

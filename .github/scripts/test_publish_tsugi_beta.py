import copy
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import publish_tsugi_beta as beta


class BetaPublication(unittest.TestCase):
    def setUp(self):
        self.spec = {
            "packaging_commit": "b" * 40, "packaging_run_id": "567", "packaging_run_attempt": "1",
            "artifact_id": "891", "archive_sha256": "c" * 64, "installer_sha256": "d" * 64,
        }
        self.run = dict(id=567, run_attempt=1, head_sha="b"*40, head_branch=beta.BRANCH,
                        path=beta.PACKAGE_WORKFLOW, event="push", status="completed", conclusion="success")
        self.artifact = dict(id=891, expired=False, digest="sha256:" + self.spec["archive_sha256"],
                             name="Tsugi-Windows-x64-Beta-Setup",
                             workflow_run=dict(id=567, head_sha="b"*40, head_branch=beta.BRANCH))
        self.jobs = [dict(conclusion="success", steps=[
            dict(name=n, conclusion="success") for n in [
                "Verify the exact approved candidate and archive",
                "Build correctly versioned Beta 1 setup from the accepted app bytes",
                "Verify per-user clean install, stable upgrade and uninstall",
                "Verify all-users clean install, stable upgrade, Reader preparation and uninstall",
                "Verify downloadable Beta 1 setup and both provenance identities",
            ]
        ])]
        self.assets = {n: c * 64 for n, c in zip(beta.OWNER_ASSETS, "def")}
        self.release = dict(id=42, tag_name=beta.TAG, target_commitish=beta.SOURCE, body="notes\n",
                            prerelease=True, draft=False, html_url=beta.PUBLIC + beta.PATH,
                            assets=[dict(name=n, state="uploaded", size=10, digest="sha256:" + digest,
                                         browser_download_url=beta.ASSET_BASE + n) for n, digest in self.assets.items()])

    def test_requires_exact_run_and_artifact(self):
        beta.manifest(self.spec)
        beta.verify_run(self.spec, self.run, self.artifact, self.jobs)
        for key in ("head_sha", "status", "conclusion", "head_branch", "path", "run_attempt"):
            with self.subTest(key=key):
                with self.assertRaises(beta.Refused):
                    beta.verify_run(self.spec, self.run | {key:"wrong"}, self.artifact, self.jobs)
        for key, invalid in {"workflow_run": {}, "expired": True, "digest": "unknown"}.items():
            with self.subTest(key=key):
                with self.assertRaises(beta.Refused):
                    beta.verify_run(self.spec, self.run, self.artifact | {key: invalid}, self.jobs)
        with self.assertRaises(beta.Refused):
            beta.verify_run(self.spec, self.run, self.artifact, self.jobs[:-1])
        with self.assertRaises(beta.Refused):
            beta.verify_run(self.spec, self.run, self.artifact, [self.jobs[0] | {"steps": self.jobs[0]["steps"][:-1]}])
        with self.assertRaises(beta.Refused):
            beta.manifest(self.spec | {"artifact_id": "123;false"})

    def test_only_exact_prerelease_and_assets(self):
        self.assertEqual(set(beta.verify_release(self.release, "notes\n", self.assets)), set(self.assets))
        for key, invalid in {"target_commitish":"rival", "prerelease": False, "tag_name":"v0.9.0", "body":"different", "html_url":"https://example.test"}.items():
            with self.subTest(key=key):
                with self.assertRaises(beta.Refused):
                    beta.verify_release(self.release | {key: invalid}, "notes\n", self.assets)
        with self.assertRaises(beta.Refused):
            beta.verify_release(self.release | {"assets": self.release["assets"][:-1]}, "notes\n", self.assets)
        with self.assertRaises(beta.Refused):
            beta.verify_release(self.release | {"assets": self.release["assets"] + self.release["assets"][:1]}, "notes\n", self.assets)
        draft = copy.deepcopy(self.release)
        draft.update(draft=True, html_url=beta.PUBLIC + "/releases/tag/untagged")
        draft["assets"] = draft["assets"][:1]
        draft["assets"][0]["browser_download_url"] = beta.PUBLIC + "/releases/download/untagged/" + beta.INST
        self.assertEqual(set(beta.verify_release(draft, "notes\n", self.assets, draft=True, complete=False)), {beta.INST})

    def test_exact_package_only(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            binary = b"MZfixture"
            sha = hashlib.sha256(binary).hexdigest()
            info = dict(repository=beta.REPO, commit=beta.SOURCE, run_id=beta.SOURCE_RUN,
                        run_attempt=beta.SOURCE_ATTEMPT, tag=beta.TAG, architecture="windows-x64",
                        portable_payload_sha256=beta.PORTABLE, installer_sha256=sha, windows_version="0.9.0",
                        display_version="0.9.0-beta.1", packaging_commit=self.spec["packaging_commit"],
                        packaging_run_id=self.spec["packaging_run_id"], packaging_run_attempt=self.spec["packaging_run_attempt"])
            archive = root / "setup.zip"
            def write(data):
                with ZipFile(archive, "w") as z:
                    z.writestr(beta.INST, binary)
                    z.writestr(beta.CHECK, f"{sha}  {beta.INST}\r\n")
                    z.writestr(beta.INFO, b"\xef\xbb\xbf"+json.dumps(data).encode())
                return self.spec | dict(archive_sha256=beta.digest(archive), installer_sha256=sha)
            spec = write(info)
            beta.verify_setup(spec, archive, root / "unpacked")
            with self.assertRaises(beta.Refused):
                beta.verify_setup(spec | {"archive_sha256": "0"*64}, archive, root / "unpacked")
            for old in ({"tag":"v0.1.27"}, {"packaging_run_attempt":"2"}, {"commit":"a"*40}):
                with self.subTest(old=old):
                    with self.assertRaises(beta.Refused):
                        beta.verify_setup(write(info | old), archive, root / "unpacked")

    def test_discord_post_uses_beta_release_and_image(self):
        post = beta.discord_payload()
        self.assertEqual(post["allowed_mentions"]["parse"], [])
        entry = post["embeds"][0]
        self.assertEqual(entry["url"], beta.PUBLIC+beta.PATH)
        self.assertEqual(entry["image"]["url"], beta.ASSET_BASE+beta.GRID)
        self.assertIn("beta, separate from the stable release", entry["description"])
        self.assertNotIn("/releases/latest", json.dumps(post))

    def test_target_requires_public_tag_exact_when_published(self):
        ref = dict(ref=f"refs/heads/release-target/{beta.TAG}", object=dict(type="commit", sha=beta.SOURCE))
        tag = dict(ref=f"refs/tags/{beta.TAG}", object=dict(type="commit", sha=beta.SOURCE))
        with patch.object(beta, "gh", side_effect=[ref, []]):
            beta.assert_target(True)
        with patch.object(beta, "gh", side_effect=[ref, [tag]]):
            beta.assert_target(False)
        with patch.object(beta, "gh", side_effect=[ref, []]):
            with self.assertRaises(beta.Refused):
                beta.assert_target(False)


if __name__ == "__main__":
    unittest.main()

from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import os
import unittest
from unittest.mock import patch

from verify_local_sync import FIXTURE_DIR, Local, Reader, SyncYomi, readback, seed_reader_chapter, test_v1, verify_digest, verify_inputs, wire

FIXTURE=Path(os.environ["TSUGI_LOCAL_SYNC_FIXTURE"]) if "TSUGI_LOCAL_SYNC_FIXTURE" in os.environ else (
    next(FIXTURE_DIR.glob("offline-*/*cbz")).parent)
ORACLE, ARCHIVE=verify_inputs(FIXTURE)

class FakeV1:
    """Synthetic double for driver assertions, not a SyncYomi implementation."""
    def __init__(self):
        self.payload=None
        self.tag=None
        self.n=0
        self.rejections=[]
    def capabilities(self):
        pass
    def get(self,status=(200,),etag=None):
        code=404 if self.payload is None else 304 if self.tag==etag else 200
        assert code in status
        return self.tag, self.payload if code==200 else b""
    def put(self,payload,status=(200,),etag=None,invalid_key=False):
        code=403 if invalid_key else 412 if etag!=self.tag else 200
        assert code in status
        if code!=200:
            self.rejections.append(code)
            return
        self.payload=payload
        self.n+=1
        self.tag="uuid="+str(self.n)
        return self.tag


class AcceptanceDriver(unittest.TestCase):
    def make_wire(self, source=0, title=ORACLE["mangaUrl"], chapter=ORACLE["chapterUrl"], index=7):
        return wire(source,title,chapter,index,100,ORACLE["nowMs"])

    def test_exact_identity_wrong_source_title_chapter_page_and_duplicate_rejected(self):
        data=self.make_wire()
        self.assertEqual(readback(data,ORACLE,8),8)
        for kwargs in ({"source":1},{"title":"wrong-title"},{"chapter":"wrong-chapter"},{"index":8}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                readback(self.make_wire(**kwargs),ORACLE,8)
        with self.assertRaisesRegex(ValueError,"ambiguous"):
            readback(data+data,ORACLE,8)

    def test_stale_and_unauthorized_writes_are_required(self):
        fake=FakeV1()
        test_v1(fake,ORACLE,ORACLE["nowMs"])
        self.assertEqual(fake.rejections,[403,412])
        self.assertEqual(readback(fake.payload,ORACLE,8),8)

    def test_seed_uses_exact_folder_identity_and_original_numbered_image(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/"Chapter 1"
            seed_reader_chapter(ARCHIVE,path)
            self.assertEqual(len(list(path.glob("*.png"))),12)
            self.assertEqual(hashlib.sha256((path/"08.png").read_bytes()).hexdigest(),ORACLE["visiblePageSha256"])
            self.assertEqual(path.suffix,"")

    def test_rejects_non_release_bytes_without_executing_them(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/"release"
            path.write_bytes(b"synthetic release fixture")
            with self.assertRaisesRegex(ValueError,"release SHA-256"):
                verify_digest(path,"0"*64)

    def test_http_driver_rejects_off_host_and_disallows_redirect(self):
        local=Local(18101)
        with patch.object(local.opener,"open") as opener:
            for path in ("//attacker.invalid/api","http://127.0.0.1:18101/","/path/../../private","/api?q=hi"):
                with self.subTest(path=path), self.assertRaises(ValueError):
                    local.send("GET",path)
            opener.assert_not_called()
        self.assertTrue(any(type(h).__name__=="NoRedirect" for h in local.opener.handlers))

    def test_native_auth_contract_accepts_challenged_401_and_404_only(self):
        reader=Reader(18451,"fixture","not-a-live-secret")
        with patch.object(reader.api,"send",side_effect=[
            (401, {"WWW-Authenticate":"Basic realm=fixture"}, b'{"data":null}'),
            (404, {"WWW-Authenticate":"Basic"}, b"Not found"),
        ]) as send, patch.object(reader,"gql",return_value={"sources":{"nodes":[]}}) as gql:
            reader.verify_authentication()
            self.assertNotIn("Authorization",send.call_args_list[0].args[3])
            self.assertIn("Authorization",send.call_args_list[1].args[3])
            self.assertNotEqual(send.call_args_list[1].args[3]["Authorization"],reader.headers["Authorization"])
            self.assertEqual(send.call_args_list[1].args[4],(401,404))
            gql.assert_called_once()

    def test_native_auth_contract_rejects_plain_404_or_returned_data(self):
        reader=Reader(18451,"fixture","not-a-live-secret")
        for reply,expected in [
            ((404,{},b"Not found"),"lacked the pinned Basic"),
            ((404,{"WWW-Authenticate":"Bearer"},b"Not found"),"lacked the pinned Basic"),
            ((200,{"WWW-Authenticate":"Basic"},b"{}"),"lacked the pinned Basic"),
            ((401,{"WWW-Authenticate":"Basic"},b'{"data":{}}'),"returned GraphQL data"),
            ((404,{"WWW-Authenticate":"Basic"},b'{"data":{"sources":{"nodes":[]}}}'),"returned GraphQL data"),
        ]:
            with self.subTest(reply=reply), patch.object(reader.api,"send",return_value=reply), \
                    patch.object(reader,"gql") as gql, self.assertRaisesRegex(ValueError,expected):
                reader.verify_authentication()
                gql.assert_not_called()

    def test_native_auth_contract_requires_authenticated_nodes(self):
        reader=Reader(18451,"fixture","not-a-live-secret")
        with patch.object(reader.api,"send",return_value=(404,{"WWW-Authenticate":"Basic"},b"")), \
                patch.object(reader,"gql",return_value={"sources":None}), self.assertRaisesRegex(
                    ValueError,"did not contain nodes"):
            reader.verify_authentication()

    def test_only_new_terminal_sync_can_pass(self):
        reader=Reader(18451,"fixture","not-a-live-secret")
        with patch.object(reader,"gql",side_effect=[
            {"lastSyncStatus":{"state":"SUCCESS","startDate":"40","endDate":"42"}},
            {"startSync":{"clientMutationId":"fixture-id","result":"SUCCESS"}},
            {"lastSyncStatus":{"state":"SUCCESS","startDate":"40","endDate":"42"}},
            {"lastSyncStatus":{"state":"SUCCESS","startDate":"55","endDate":"56"}},
        ]) as gql, patch("verify_local_sync.secrets.token_hex",return_value="fixture-id"),                       patch("verify_local_sync.time.sleep"):
            reader.run_sync()
            self.assertEqual(gql.call_count,4)

    def test_new_failed_sync_does_not_count_as_success(self):
        reader=Reader(18451,"fixture","not-a-live-secret")
        with patch.object(reader,"gql",side_effect=[
            {"lastSyncStatus":None},
            {"startSync":{"clientMutationId":"fixture-id","result":"SUCCESS"}},
            {"lastSyncStatus":{"state":"ERROR","startDate":"55","endDate":"56"}},
        ]), patch("verify_local_sync.secrets.token_hex",return_value="fixture-id"):
            with self.assertRaisesRegex(ValueError,"terminated with error"):
                reader.run_sync()


if __name__=="__main__":
    unittest.main()

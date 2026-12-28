import json
import tempfile
import unittest
from pathlib import Path

from accdrv import redact
from accdrv.errors import Refused
from accdrv.recorder import Recorder

KEY = b"k" * 32
RAW = ["conn-7f3a9c", "dev-52be10", "AA:BB:CC:11:22:33", "Test Pixel Phone"]
CASE = {"id": "c", "required_actions": [], "observations": [], "required_controls": []}


class RedactorTests(unittest.TestCase):
    def test_an_account_identifier_is_replaced_by_a_keyed_hash(self):
        r = redact.Redactor(KEY)
        for sid in ("S-1-5-21-1111111111-222222222-3333333333-1001", "S-1-12-1-1111111111-2222222222-333333333-444444444"):
            with self.subTest(sid=sid):
                text = r.structure({"object": rf"\REGISTRY\USER\{sid}_Classes\x"})["object"]
                self.assertNotIn(sid, text)
                self.assertRegex(text, r"\\sid-hmac:[0-9a-f]{16}_Classes\\x$")

    def setUp(self):
        self.r = redact.Redactor(KEY)

    def doc(self):
        return {"events": [{"connection_handle": RAW[0], "device_handle": RAW[1], "platform_hint": RAW[2], "label": RAW[3]}],
                "seen": [RAW[0], {RAW[0]: 1}], "error": f"link {RAW[0]} at {RAW[2]} lost", "label2": "x", "other": "unchanged value"}

    def test_the_size_name_of_a_transfer_stays_readable(self):
        """The validator finds each transfer by it; a transfer names a test size, never a device."""
        out = self.r.structure({"transfers": [{"slot": "A", "label": "chunk-1", "expected_sha256": "ab" * 32}],
                                "devices": [{"label": "chunk-1"}]})
        self.assertEqual(out["transfers"][0]["label"], "chunk-1")
        self.assertTrue(out["devices"][0]["label"].startswith("hmac:"))

    def test_no_raw_value_remains_and_equal_handles_get_equal_aliases(self):
        out = self.r.structure(self.doc())
        text = json.dumps(out)
        for raw in RAW:
            self.assertNotIn(raw, text)
        self.assertEqual(out["events"][0]["connection_handle"], "connection-1")
        self.assertEqual(out["events"][0]["device_handle"], "device-1")
        self.assertEqual(out["seen"], ["connection-1", {"connection-1": 1}])
        self.assertTrue(out["events"][0]["platform_hint"].startswith("hmac:"))
        self.assertEqual(out["other"], "unchanged value")

    def test_a_label_is_replaced_only_as_the_value_of_its_key(self):
        out = self.r.structure({"label": "Veles", "bundle": "me.nagaev.veles.debug"})
        self.assertTrue(out["label"].startswith("hmac:"))
        self.assertEqual(out["bundle"], "me.nagaev.veles.debug")

    def test_a_handle_keeps_its_alias_in_later_documents(self):
        self.r.structure({"connection_handle": RAW[0]})
        self.assertEqual(self.r.structure({"note": f"closed {RAW[0]}"}), {"note": "closed connection-1"})

    def test_identity_is_keyed_and_stable(self):
        self.assertRegex(self.r.identity("phone", "x"), r"^[0-9a-f]{64}$")
        self.assertEqual(self.r.identity("phone", "x"), self.r.identity("phone", "x"))
        self.assertNotEqual(self.r.identity("phone", "x"), redact.Redactor(b"j" * 32).identity("phone", "x"))

    def test_the_login_name_is_removed_from_paths(self):
        r = redact.Redactor(KEY, login="alice")
        self.assertEqual(r.path("/home/alice/work"), "/home/<user>/work")
        self.assertEqual(r.path("C:\\Users\\Alice\\work"), "C:\\Users\\<user>\\work")
        self.assertEqual(r.path("/opt/alicex"), "/opt/alicex")

    def test_the_recorder_writes_no_raw_value_and_leaves_bytes_alone(self):
        with tempfile.TemporaryDirectory() as d:
            rec = Recorder(Path(d) / "run", CASE, redactor=self.r)
            rec.capture("ev", "host_events", self.doc())
            rec.capture("raw", "host_events", RAW[0].encode())
            rec.fields["links"] = {"connection_handle": RAW[0]}
            rec.block(f"link {RAW[0]} lost")
            rec.finalize()
            texts = [(Path(d) / "run" / n).read_text() for n in ("captures/ev", "run.json")]
            for raw in RAW:
                for text in texts:
                    self.assertNotIn(raw, text)
            self.assertEqual((Path(d) / "run" / "captures" / "raw").read_bytes(), RAW[0].encode())
            self.assertNotIn(KEY.decode(), "".join(texts))


class WorkRootTests(unittest.TestCase):
    def test_a_root_below_home_or_with_the_login_name_is_refused(self):
        for root in ("/home/alice/acc", "/home/alice", "/srv/alice/acc"):
            with self.assertRaises(Refused):
                redact.check_work_root(root, home="/home/alice", login="alice")
        redact.check_work_root("/Users/Shared/veles-acceptance", home="/Users/alice", login="alice")


if __name__ == "__main__":
    unittest.main()

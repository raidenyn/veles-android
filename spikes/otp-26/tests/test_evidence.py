import json
import tempfile
import unittest
from pathlib import Path

from otp26 import evidence
from tests import logs

CRYPTO = {"fixtures": [{"id": i, "input": {"kind": "spake2_pairing"}} for i in sorted(logs.IDS)]}
FACTS = {"host": {"cpu": "test"}, "tools": {"qemu": "9"}, "firmware": {"plain": 1, "qemu": 2}}


def recorded_logs():
    build = "".join(logs.line("build", variant=v, exit=0) + "\n" for v in ("plain", "qemu"))
    run = logs.good_log() + logs.line("radio-attempt") + "\n"
    return {
        "linux": logs.good_log("linux"),
        "ble": logs.ble_trace(),
        "firmware-build": "compiling\n" + build,
        "qemu": run,
        "qemu-plain": "calibration\n",
        "qemu-wall": run,
    }


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        evidence.record(self.folder, recorded_logs(), CRYPTO, FACTS)

    def summary(self):
        return json.loads((self.folder / "summary.json").read_text())

    def edit(self, name, old, new):
        path = self.folder / name
        text = path.read_text()
        self.assertIn(old, text)
        path.write_text(text.replace(old, new, 1))

    def problems(self):
        return " | ".join(evidence.check(self.folder, CRYPTO))

    def test_a_recorded_folder_passes(self):
        self.assertEqual(evidence.check(self.folder, CRYPTO), [])
        summary = self.summary()
        self.assertEqual(summary["recommendation"], {"value": "GO", "failed_rules": []})
        self.assertEqual(summary["qemu"]["radio"], "no result")
        self.assertEqual(summary["qemu"]["wall"]["login_ns_median"], 1_000_000)
        self.assertEqual(summary["qemu"]["plain_last_line"], "calibration")
        self.assertEqual(summary["host"], FACTS["host"])

    def test_every_alteration_is_a_problem(self):
        for name, old, new in (
            ("qemu.log", '"ns": 1000000', '"ns": 1000001'),
            ("qemu.log", '"event": "vector"', '"event": "radio-up"'),
            ("firmware-build.log", '"exit": 0', '"exit": 1'),
            ("summary.json", '"GO"', '"NO-GO"'),
        ):
            with self.subTest(change=(name, old)):
                evidence.record(self.folder, recorded_logs(), CRYPTO, FACTS)
                self.edit(name, old, new)
                self.assertNotEqual(self.problems(), "")

    def test_a_missing_file_is_a_problem(self):
        for name in ("ble.log", "summary.json"):
            with self.subTest(name=name):
                evidence.record(self.folder, recorded_logs(), CRYPTO, FACTS)
                (self.folder / name).unlink()
                self.assertIn(name, self.problems())

    def test_a_home_path_is_a_problem(self):
        for path in ("/home/alice/x", "/Users/alice/x"):
            with self.subTest(path=path):
                private = {**recorded_logs(), "qemu-plain": f"at {path}\n"}
                evidence.record(self.folder, private, CRYPTO, FACTS)
                self.assertIn("home path", self.problems())

    def test_a_home_folder_below_the_cache_is_not_private(self):
        inside = {**recorded_logs(), "qemu-plain": "HOME=<cache>/home/x\n"}
        evidence.record(self.folder, inside, CRYPTO, FACTS)
        self.assertEqual(evidence.check(self.folder, CRYPTO), [])

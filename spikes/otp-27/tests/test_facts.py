import subprocess
import tempfile
import unittest
from pathlib import Path

from otp27 import facts


def answering(status=""):
    answers = {"rev-parse": "abc123\n", "status": status, "version": "27.0\n", "--version": "v22.0.0\n"}

    def run(argv, **kwargs):
        key = next(word for word in argv if word in answers)
        return subprocess.CompletedProcess(argv, 0, answers[key], "")

    return run


class FactsTest(unittest.TestCase):
    def test_host_is_read_from_the_system_files(self):
        found = facts.host_facts("model name\t: Big CPU\n", "MemTotal:       16777216 kB\n",
                                 'PRETTY_NAME="Ubuntu"\n', "6.1", 8)
        self.assertEqual(found, {"cpu": "Big CPU", "cores": 8, "memory_gib": 16.0, "os": "Ubuntu", "kernel": "6.1"})
        self.assertEqual(facts.host_facts("", "", "", "k", 1)["cpu"], "unknown")

    def test_tools_name_the_pins_and_the_versions(self):
        found = facts.tools(answering())
        self.assertEqual(found["docker"], "27.0")
        self.assertEqual(found["node"], "v22.0.0")
        self.assertEqual(found["bumble"], "0.0.236")
        self.assertEqual(found["emulator"], "37.3.10")

    def test_apk_names_commit_digest_and_dirtiness(self):
        with tempfile.TemporaryDirectory() as folder:
            apk = Path(folder) / "app.apk"
            apk.write_bytes(b"apk")
            clean = facts.apk(Path(folder), apk, answering())
            dirty = facts.apk(Path(folder), apk, answering(" M android/x\n"))
        self.assertEqual(clean["commit"], "abc123")
        self.assertEqual((clean["dirty"], dirty["dirty"]), (False, True))
        self.assertRegex(clean["sha256"], "^[0-9a-f]{64}$")

    def test_dirty_looks_at_the_inputs_only(self):
        seen = []

        def run(argv, **kwargs):
            seen.append(argv)
            return answering()(argv)

        with tempfile.TemporaryDirectory() as folder:
            apk = Path(folder) / "a"
            apk.write_bytes(b"")
            facts.apk(Path(folder), apk, run)
        status = next(argv for argv in seen if "status" in argv)
        for scope in ("android", "rust", "protocol", "web-extension", "spikes/otp-27",
                      ":(exclude)spikes/otp-27/evidence"):
            self.assertIn(scope, status)

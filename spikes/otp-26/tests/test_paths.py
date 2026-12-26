import subprocess
import sys
import unittest
from pathlib import Path

from otp26.paths import REPO, ROOT, cache_dir


class PathsTest(unittest.TestCase):
    def test_root_does_not_depend_on_the_working_directory(self):
        code = f"import sys; sys.path.insert(0, {str(ROOT)!r}); from otp26.paths import ROOT; print(ROOT)"
        out = subprocess.run([sys.executable, "-c", code], cwd="/", capture_output=True, text=True, check=True)
        self.assertEqual(out.stdout.strip(), str(ROOT))
        self.assertEqual(ROOT.name, "otp-26")
        self.assertTrue((REPO / "protocol/v1/fixtures/crypto.json").is_file())

    def test_cache_dir(self):
        home = Path("/home/x")
        self.assertEqual(cache_dir({}, home), home / ".cache/veles-otp26")
        self.assertEqual(cache_dir({"VELES_OTP26_CACHE": "/big/c"}, home), Path("/big/c"))
        with self.assertRaises(ValueError):
            cache_dir({"VELES_OTP26_CACHE": "relative"}, home)

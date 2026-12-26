import unittest
from pathlib import Path

from otp27 import paths


class PathsTest(unittest.TestCase):
    def test_root_and_repo(self):
        self.assertEqual(paths.ROOT.name, "otp-27")
        self.assertEqual(paths.REPO, paths.ROOT.parents[1])

    def test_cache_defaults_below_home(self):
        self.assertEqual(paths.cache_dir({}, Path("/h")), Path("/h/.cache/veles-otp27"))

    def test_absolute_override(self):
        self.assertEqual(paths.cache_dir({"VELES_OTP27_CACHE": "/c"}, Path("/h")), Path("/c"))

    def test_relative_override_is_refused(self):
        with self.assertRaises(ValueError):
            paths.cache_dir({"VELES_OTP27_CACHE": "c"}, Path("/h"))

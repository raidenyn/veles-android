import unittest

from otp26.paths import ROOT
from otp26.pins import load

PINS = load()


class PinsTest(unittest.TestCase):
    def test_the_dockerfile_starts_from_the_pinned_base(self):
        text = (ROOT / "container/Dockerfile").read_text()
        self.assertIn(f"FROM {PINS.container_base}\n", text)
        self.assertIn("@sha256:", PINS.container_base)

    def test_the_python_requirements_hold_the_pinned_bumble_with_hashes(self):
        text = (ROOT / "ble/requirements.txt").read_text()
        self.assertIn(f"bumble=={PINS.bumble} \\", text)
        self.assertIn("--hash=sha256:", text)

    def test_downloads_are_pinned(self):
        self.assertEqual(len(PINS.qemu_sha256), 64)
        self.assertEqual(len(PINS.idf_commit), 40)
        self.assertTrue(PINS.idf_url.endswith("esp-idf.git"))

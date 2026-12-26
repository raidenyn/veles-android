import json
import tempfile
import unittest
from pathlib import Path

from otp27 import pins


class PinsTest(unittest.TestCase):
    def test_committed_pins(self):
        loaded = pins.load()
        self.assertEqual(loaded.api, 36)
        self.assertEqual(loaded.bumble, "0.0.236")
        self.assertEqual(
            [archive.unpack_to for archive in loaded.archives],
            ["emulator", "platform-tools", "system-images/android-36/google_apis/x86_64"],
        )
        self.assertIn("@sha256:", loaded.container_base)

    def test_a_short_digest_is_refused(self):
        document = json.loads((pins.ROOT / "pins.json").read_text())
        document["archives"][0]["sha256"] = "abc"
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "pins.json"
            path.write_text(json.dumps(document))
            with self.assertRaises(ValueError):
                pins.load(path)

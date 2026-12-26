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

    def test_the_crate_and_idf_pins_match_the_firmware_sources(self):
        manifest = (ROOT / "firmware/Cargo.toml").read_text()
        for crate, version in PINS.crates.items():
            self.assertRegex(manifest, rf'(?m)^{crate} = .*"={version}"')
        main = (ROOT / "firmware/src/main.rs").read_text()
        self.assertIn(f'"esp32-nimble {PINS.crates["esp32-nimble"]}"', main)
        config = (ROOT / "firmware/.cargo/config.toml").read_text()
        self.assertIn(f'ESP_IDF_VERSION = "{PINS.idf_version}"', config)

    def test_every_idf_python_package_has_one_exact_version(self):
        lines = (ROOT / "idf-python.constraints.txt").read_text().split()
        self.assertTrue(lines)
        for line in lines:
            self.assertRegex(line, r"^[A-Za-z0-9_.-]+==[A-Za-z0-9_.+]+$")

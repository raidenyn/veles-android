import contextlib
import io
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import harness
from otp26.paths import ROOT
from otp26.pins import load

PINS = load()
VERSIONS = {
    ("rustc", "+esp", "--version"): f"{PINS.esp_rustc}\n",
    ("rustc", f"+{PINS.rustc}", "--version"): f"rustc {PINS.rustc}\n",
    ("cargo", "install", "--list"): f"ldproxy v{PINS.ldproxy}:\n",
    ("espflash", "--version"): f"espflash {PINS.espflash}\n",
}
PINNED = (ROOT / "idf-python.constraints.txt").read_text().split()


def healthy(command):
    """Every tool answers with its pinned version; any other program fails."""
    if command.argv[0] == "git":
        return subprocess.CompletedProcess(command.argv, 0, f"{PINS.idf_commit}\n", "")
    if command.argv[0] == "docker":
        return subprocess.CompletedProcess(command.argv, 0, "ok\n", "")
    if command.argv in VERSIONS:
        return subprocess.CompletedProcess(command.argv, 0, VERSIONS[command.argv], "")
    return subprocess.CompletedProcess(command.argv, 101, "", "error[E0425]: no such value\n")


class CliTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.dict(os.environ, {"VELES_OTP26_CACHE": folder.name})
        patch.start()
        self.addCleanup(patch.stop)

    def install_idf(self, packages=None):
        """What `setup` leaves in the cache: the checkout and the two Python environments."""
        cache = Path(os.environ["VELES_OTP26_CACHE"])
        (cache / "espressif/esp-idf" / PINS.idf_version).mkdir(parents=True)
        for tools_folder in ("idf-linux-tools", "espressif"):
            site = cache / tools_folder / "python_env/idf5.5_py3_env/lib/python3/site-packages"
            for line in packages or PINNED:
                (site / f"{line.replace('==', '-')}.dist-info").mkdir(parents=True)

    def run_captured(self, argv, runner=None):
        errors, output = io.StringIO(), io.StringIO()
        with contextlib.redirect_stderr(errors), contextlib.redirect_stdout(output):
            code = harness.main(argv, **({"run": runner} if runner else {}))
        return code, errors.getvalue(), output.getvalue()

    def run_main(self, argv, runner=None):
        return self.run_captured(argv, runner)[:2]

    def test_missing_docker_exits_2_without_a_traceback(self):
        def missing(command):
            raise FileNotFoundError(command.argv[0])

        code, errors = self.run_main(["setup"], missing)
        self.assertEqual(code, 2)
        self.assertIn("docker", errors)
        self.assertNotIn("Traceback", errors)

    def test_docker_without_permission_exits_2_with_the_reason(self):
        def denied(command):
            return subprocess.CompletedProcess(command.argv, 1, "", "permission denied on the socket")

        code, errors = self.run_main(["setup"], denied)
        self.assertEqual(code, 2)
        self.assertIn("permission denied", errors)

    def test_an_unknown_command_exits_2(self):
        self.assertEqual(self.run_main(["nonsense"])[0], 2)

    def test_a_relative_cache_exits_2(self):
        with mock.patch.dict(os.environ, {"VELES_OTP26_CACHE": "relative"}):
            self.assertEqual(self.run_main(["setup"])[0], 2)

    def test_temporary_files_go_below_the_cache(self):
        seen = []

        def stop(command):
            seen.append(os.environ.get("TMPDIR"))
            raise FileNotFoundError(command.argv[0])

        with mock.patch.dict(os.environ):
            os.environ.pop("TMPDIR", None)
            self.run_main(["setup"], stop)
        self.assertEqual(seen, [os.path.join(os.environ["VELES_OTP26_CACHE"], "tmp")])

    def test_check_without_evidence_exits_1(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(harness, "EVIDENCE", Path(folder)):
            self.assertEqual(self.run_main(["check"])[0], 1)

    def test_record_belongs_to_all(self):
        self.assertEqual(self.run_main(["ble", "--record"])[0], 2)

    def test_a_failed_leg_keeps_its_log_and_says_where(self):
        self.install_idf()
        code, _, output = self.run_captured(["linux"], healthy)
        kept = Path(os.environ["VELES_OTP26_CACHE"], "logs", "linux.log")
        self.assertEqual(code, 1)
        self.assertIn("error[E0425]", kept.read_text())
        self.assertIn(str(kept), output)
        self.assertIn("error[E0425]", output)

    def test_docker_without_permission_stops_a_single_leg_with_exit_2(self):
        def denied(command):
            code = 1 if command.argv[0] == "docker" else 0
            return subprocess.CompletedProcess(command.argv, code, "", "permission denied on the socket")

        for leg in ("linux", "qemu"):
            with self.subTest(leg=leg):
                code, errors, output = self.run_captured([leg], denied)
                self.assertEqual(code, 2)
                self.assertIn("permission denied", errors)
                self.assertNotIn("missing", output)

    def test_another_tool_version_stops_a_single_leg_with_exit_2(self):
        def old(command):
            if command.argv[0] == "docker":
                return healthy(command)
            return subprocess.CompletedProcess(command.argv, 0, "version 0.0.1\n", "")

        for leg in ("linux", "firmware"):
            with self.subTest(leg=leg):
                code, errors, _ = self.run_captured([leg], old)
                self.assertEqual(code, 2)
                self.assertIn("0.0.1", errors)

    def test_qemu_without_the_emulator_exits_2(self):
        code, errors, _ = self.run_captured(["qemu"], healthy)
        self.assertEqual(code, 2)
        self.assertIn("setup", errors)

    def test_a_missing_idf_checkout_stops_a_single_leg_with_exit_2(self):
        for leg in ("linux", "firmware"):
            with self.subTest(leg=leg):
                code, errors, _ = self.run_captured([leg], healthy)
                self.assertEqual(code, 2)
                self.assertIn("ESP-IDF", errors)

    def test_an_idf_checkout_at_another_commit_exits_2(self):
        def moved(command):
            if command.argv[0] == "git":
                return subprocess.CompletedProcess(command.argv, 0, "f" * 40 + "\n", "")
            return healthy(command)

        self.install_idf()
        for leg in ("linux", "firmware"):
            with self.subTest(leg=leg):
                code, errors, _ = self.run_captured([leg], moved)
                self.assertEqual(code, 2)
                self.assertIn(PINS.idf_commit, errors)

    def test_another_idf_python_package_version_exits_2(self):
        self.install_idf(["esptool==0.0.1"])
        for leg in ("linux", "firmware"):
            with self.subTest(leg=leg):
                code, errors, _ = self.run_captured([leg], healthy)
                self.assertEqual(code, 2)
                self.assertIn("esptool 0.0.1", errors)

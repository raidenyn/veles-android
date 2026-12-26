import contextlib
import io
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import harness


class CliTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.dict(os.environ, {"VELES_OTP26_CACHE": folder.name})
        patch.start()
        self.addCleanup(patch.stop)

    def run_main(self, argv, runner=None):
        errors = io.StringIO()
        with contextlib.redirect_stderr(errors), contextlib.redirect_stdout(io.StringIO()):
            code = harness.main(argv, **({"run": runner} if runner else {}))
        return code, errors.getvalue()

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

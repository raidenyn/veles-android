import contextlib
import io
import os
import tempfile
import unittest
from unittest import mock

import harness

from tests.fakes import Runner


class CliTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        patch = mock.patch.dict(os.environ, {"VELES_OTP27_CACHE": temp.name})
        patch.start()
        self.addCleanup(patch.stop)

    def run_captured(self, argv, run=None):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            code = harness.main(argv, run=run or Runner())
        return code, err.getvalue()

    def test_an_unknown_command_exits_2(self):
        self.assertEqual(self.run_captured(["dance"])[0], 2)

    def test_record_belongs_to_all(self):
        code, err = self.run_captured(["build", "--record"])
        self.assertEqual(code, 2)
        self.assertIn("--record", err)

    def test_setup_without_the_licence_exits_2(self):
        run = Runner()
        code, err = self.run_captured(["setup"], run)
        self.assertEqual(code, 2)
        self.assertIn("--accept-android-sdk-license", err)
        self.assertEqual(run.calls, [])

    def test_run_before_setup_names_setup(self):
        code, err = self.run_captured(["run"])
        self.assertEqual(code, 2)
        self.assertIn("harness.py setup", err)

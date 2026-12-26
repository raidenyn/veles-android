import os
import tempfile
import unittest
from pathlib import Path

from otp27 import emulator, tools
from otp27.pins import load

from tests.fakes import Runner


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        self.now += 1
        return self.now


def answering(booted="1", code=0):
    def answer(argv):
        return code if argv[1] == "exec" else 0

    class Booting(Runner):
        def __call__(self, argv, **kwargs):
            result = super().__call__(argv, **kwargs)
            result.stdout = f"{booted}\n" if "getprop" in argv else "out\n"
            return result

    return Booting(answer)


class BootTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name)

    def boot(self, run):
        return emulator.booted(self.cache, load(), 993, run, lambda seconds: None, Clock())

    def started(self, run):
        return next(argv for argv, _ in run.calls if argv[1] == "run")

    def stopped(self, run):
        return [argv for argv, _ in run.calls if argv[1] == "rm"]

    def test_container_is_offline_with_kvm_and_a_read_only_sdk(self):
        run = answering()
        with self.boot(run) as phone:
            argv = self.started(run)
            text = " ".join(argv)
            self.assertIn("--network none", text)
            self.assertIn("--device /dev/kvm", text)
            self.assertIn("--group-add 993", text)
            self.assertIn(f"{self.cache}/sdk:/sdk:ro", argv)
            self.assertIn(f"--name veles-otp27-{os.getpid()}", text)
            self.assertIn("-no-window", argv)
            self.assertEqual(phone.name, f"veles-otp27-{os.getpid()}")
            avd = phone.folder / "avd"
            self.assertIn("target=android-36", (avd / "veles.ini").read_text())
            config = (avd / "veles.avd/config.ini").read_text()
            self.assertIn("image.sysdir.1=system-images/android-36/google_apis/x86_64/", config)
            self.assertIn("hw.ramSize=3072", config)
        self.assertEqual(self.stopped(run), [["docker", "rm", "-f", f"veles-otp27-{os.getpid()}"]])

    def test_the_container_is_stopped_when_the_body_fails_or_is_interrupted(self):
        for error in (ValueError, KeyboardInterrupt):
            run = answering()
            with self.subTest(error=error), self.assertRaises(error):
                with self.boot(run):
                    raise error
            self.assertEqual(len(self.stopped(run)), 1)

    def test_a_boot_that_times_out_stops_the_container(self):
        run = answering(booted="0")
        with self.assertRaises(tools.ToolError):
            with self.boot(run):
                pass
        self.assertEqual(len(self.stopped(run)), 1)
        self.assertEqual(sum("getprop" in argv for argv, _ in run.calls), emulator.BOOT_POLLS)

    def test_seconds_come_from_the_clock_and_the_run_folder_is_removed(self):
        run = answering()
        with self.boot(run) as phone:
            self.assertGreater(phone.seconds, 0)
            folder = phone.folder
        self.assertFalse(folder.exists())

    def test_adb_runs_in_the_container_and_a_failure_raises(self):
        run = Runner(lambda argv: 1)
        phone = emulator.Emulator("veles-otp27-1", self.cache, run)
        with self.assertRaises(tools.ToolError):
            phone.adb("shell", "true")
        self.assertEqual(run.calls[0][0], ["docker", "exec", "veles-otp27-1", "/sdk/platform-tools/adb", "shell", "true"])
        self.assertEqual(phone.link_argv(),
                         ["docker", "exec", "-i", "veles-otp27-1", "/opt/link/bin/python", "/link/link.py"])


class EnvironmentTest(unittest.TestCase):
    def test_netsim_and_bumble_use_the_same_folder(self):
        # netsimd writes netsim.ini to TMPDIR; Bumble looks in XDG_RUNTIME_DIR first.
        self.assertEqual(emulator._ENVIRONMENT["XDG_RUNTIME_DIR"], emulator._ENVIRONMENT["TMPDIR"])

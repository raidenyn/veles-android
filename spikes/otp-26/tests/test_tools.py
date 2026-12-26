import hashlib
import io
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from otp26 import tools
from otp26.pins import load

PINS = load()
DATA = b"archive bytes"
DIGEST = hashlib.sha256(DATA).hexdigest()


class Broken(io.BytesIO):
    def read(self, size=-1):
        if self.tell():
            raise OSError("connection reset")
        return super().read(4)


class FetchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.target = Path(folder.name) / "a.tar.xz"

    def fetch(self, stream, digest=DIGEST):
        tools.fetch("https://example.test/a", digest, self.target, open_url=lambda url: stream)

    def leftovers(self):
        return sorted(p.name for p in self.target.parent.iterdir())

    def test_a_wrong_digest_leaves_nothing(self):
        with self.assertRaises(tools.ToolError):
            self.fetch(io.BytesIO(b"other"))
        self.assertEqual(self.leftovers(), [])

    def test_an_interrupted_read_leaves_nothing(self):
        with self.assertRaises(tools.ToolError):
            self.fetch(Broken(DATA))
        self.assertEqual(self.leftovers(), [])

    def test_a_good_download_is_kept_and_not_fetched_again(self):
        self.fetch(io.BytesIO(DATA))
        self.assertEqual(self.target.read_bytes(), DATA)

        def refuse(url):
            raise AssertionError("fetched again")

        tools.fetch("https://example.test/a", DIGEST, self.target, open_url=refuse)


class VersionTest(unittest.TestCase):
    def test_each_tool_is_named_with_both_versions_and_the_install_command(self):
        for name, install in (
            ("rustc +esp", "espup install"),
            ("rustc +1.98.0", "rustup toolchain install"),
            ("ldproxy", "cargo install ldproxy@"),
            ("espflash", "cargo install espflash@"),
        ):
            with self.subTest(name=name), self.assertRaises(tools.ToolError) as raised:
                tools.check_version(name, "something 9.9.9", "wanted 1.2.3")
            text = str(raised.exception)
            for part in (name, "9.9.9", "1.2.3", install):
                self.assertIn(part, text)

    def test_a_longer_version_does_not_count(self):
        tools.check_version("espflash", "espflash 4.6.0\n", "espflash 4.6.0")
        with self.assertRaises(tools.ToolError):
            tools.check_version("espflash", "espflash 4.6.01\n", "espflash 4.6.0")


class PythonEnvTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.pinned = self.root / "constraints.txt"
        self.pinned.write_text("esptool==4.14.0\nesp-idf-diag==0.2.0\n")
        self.env = self.root / "env"

    def install(self, *names):
        for name in names:
            (self.env / "lib/python3.12/site-packages" / f"{name}.dist-info").mkdir(parents=True)

    def problems(self):
        return tools.python_env_problems(self.env, self.pinned)

    def test_the_pinned_versions_pass_under_either_spelling(self):
        self.install("esptool-4.14.0", "esp_idf_diag-0.2.0")
        self.assertEqual(self.problems(), [])

    def test_another_version_and_an_unpinned_package_are_named(self):
        self.install("esptool-4.15.0", "extra-1.0")
        text = " ".join(self.problems())
        for part in ("esptool 4.15.0", "4.14.0", "extra 1.0"):
            self.assertIn(part, text)


class IdfPythonInstallTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.cache = Path(folder.name)
        marker = tools.idf_tools_dir(self.cache) / "python-env-ready"
        marker.parent.mkdir(parents=True)
        marker.write_text(hashlib.sha256(tools.CONSTRAINTS.read_bytes()).hexdigest())
        self.commands = []

    def install(self):
        def runner(command):
            self.commands.append(command)
            return subprocess.CompletedProcess(command.argv, 0, "", "")

        tools._install_idf_python(PINS, self.cache, runner, Path("/repo"))

    def site(self, folder):
        return folder / "python_env/env/lib/python3/site-packages"

    def test_a_removed_environment_is_installed_again(self):
        self.install()
        self.assertEqual(len(self.commands), 1)

    def test_a_whole_environment_is_left_alone(self):
        self.site(tools.idf_tools_dir(self.cache)).mkdir(parents=True)
        self.install()
        self.assertEqual(self.commands, [])

    def test_the_repair_advice_names_the_step_that_creates_the_environment(self):
        for folder, step in (("idf-linux-tools", "setup"), ("espressif", "firmware")):
            (self.site(self.cache / folder) / "esptool-0.0.1.dist-info").mkdir(parents=True)
            with self.subTest(folder=folder), self.assertRaises(tools.ToolError) as raised:
                tools.require_idf_python(self.cache / folder)
            self.assertIn(f"`harness.py {step}`", str(raised.exception))


class CommandTest(unittest.TestCase):
    def test_run_passes_folder_environment_and_limit(self):
        command = tools.Command(("true",), Path("/tmp"), {"X": "1"}, 7.0)
        with mock.patch.object(tools.subprocess, "run") as fake:
            tools.run(command)
        args, kwargs = fake.call_args
        self.assertEqual(list(args[0]), ["true"])
        self.assertEqual((kwargs["cwd"], kwargs["timeout"], kwargs["env"]["X"]), (Path("/tmp"), 7.0, "1"))

    def test_a_missing_program_and_a_limit_are_tool_errors(self):
        for error in (FileNotFoundError("docker"), subprocess.TimeoutExpired("docker", 1)):
            def fail(command, error=error):
                raise error

            with self.subTest(error=error), self.assertRaises(tools.ToolError):
                tools.call(fail, tools.Command(("docker",), Path("/"), {}, 1.0))


class DockerArgvTest(unittest.TestCase):
    def test_the_repository_is_read_only_and_the_network_off(self):
        argv = tools.docker_argv("img", "n", Path("/c"), Path("/r"), ["ls"])
        joined = " ".join(argv)
        self.assertIn("/r:/r:ro", joined)
        self.assertIn("/c:/c ", joined)
        self.assertIn("--network none", joined)
        self.assertIn("--rm", argv)
        self.assertEqual(argv[-2:], ["img", "ls"])

    def test_setup_can_ask_for_the_network(self):
        argv = tools.docker_argv("img", "n", Path("/c"), Path("/r"), ["ls"], network=True)
        self.assertNotIn("none", argv)


def shell(script, limit=3600.0):
    return tools.Command(("sh", "-c", script), Path("/"), {}, limit)


class StreamTest(unittest.TestCase):
    def test_reading_stops_at_a_stop_text_although_the_program_runs_on(self):
        result = tools.stream(shell("echo one; echo STOP; exec tail -f /dev/null"), ("STOP",))
        self.assertEqual(result.ended, "stop-text")
        self.assertIn("one\nSTOP", result.log)

    def test_the_end_of_the_program_ends_the_stream(self):
        result = tools.stream(shell("echo out; echo err >&2"), ("never",))
        self.assertEqual(result.ended, "exit")
        self.assertIn("out", result.log)
        self.assertIn("err", result.log)

    def test_the_exit_code_of_an_ended_program_is_kept(self):
        self.assertEqual(tools.stream(shell("exit 3"), ("never",)).code, 3)

    def test_the_limit_is_read_from_the_clock(self):
        ticks = iter([0.0, 10.0])
        result = tools.stream(shell("exec tail -f /dev/null", 5.0), ("never",), clock=lambda: next(ticks))
        self.assertEqual(result.ended, "limit")

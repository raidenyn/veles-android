import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from otp26 import legs, lines, timing, tools, verdict
from otp26.pins import load
from tests import logs


def context(runner, **changes):
    values = {"cache": Path("/cache"), "repo": Path("/repo"), "pins": load(), "run": runner, **changes}
    return legs.Context(**values)


def answering(code, stdout, stderr=""):
    return lambda command: subprocess.CompletedProcess(command.argv, code, stdout, stderr)


class BleLegTest(unittest.TestCase):
    def test_a_good_trace_passes_and_the_log_keeps_both_streams(self):
        result = legs.run_ble(context(answering(0, logs.ble_trace(), "bumble.host HCI\n")))
        self.assertTrue(result.verdict.passed)
        self.assertEqual(result.name, "ble")
        self.assertIn("bumble.host HCI", result.log)
        self.assertIn('"step": "written"', result.log)

    def test_colour_codes_are_not_kept(self):
        result = legs.run_ble(context(answering(0, logs.ble_trace(), "\x1b[36mreason:\x1b[0m 19\n")))
        self.assertIn("reason: 19", result.log)
        self.assertNotIn("\x1b", result.log)

    def test_the_log_of_a_failed_run_does_not_pass_when_it_is_judged_again(self):
        result = legs.run_ble(context(answering(1, logs.ble_trace())))
        self.assertFalse(verdict.judge_ble(result.log).passed)

    def test_a_non_zero_exit_fails_although_the_trace_is_whole(self):
        result = legs.run_ble(context(answering(1, logs.ble_trace(), "Traceback")))
        self.assertFalse(result.verdict.passed)
        self.assertIn("exit 1", " ".join(result.verdict.problems))


class Sandbox(unittest.TestCase):
    """A repository with three fixtures and a cache that `setup` has filled."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.repo, self.cache = root / "repo", root / "cache"
        fixtures = [{"id": i, "input": {"kind": "spake2_pairing"}} for i in sorted(logs.IDS)]
        crypto = self.repo / "protocol/v1/fixtures/crypto.json"
        crypto.parent.mkdir(parents=True)
        crypto.write_text(json.dumps({"fixtures": fixtures}))
        (self.cache / "idf-linux-tools/python_env/idf5.5_py3.12_env/bin").mkdir(parents=True)
        self.commands = []

    def context(self, answer, **changes):
        def runner(command):
            self.commands.append(command)
            return answer(command)

        return context(runner, repo=self.repo, cache=self.cache, **changes)


class LinuxLegTest(Sandbox):
    def test_a_good_run_passes(self):
        result = self.run_app(tools.Streamed(logs.good_log("linux"), "exit"))
        self.assertEqual(result.verdict.problems, ())
        self.assertIn("built", result.log)
        self.assertEqual(self.commands[0].argv[:2], ("cargo", "build"))
        self.assertIn("--locked", self.commands[0].argv)

    def test_a_failed_build_fails_and_keeps_the_log(self):
        def answer(command):
            code = 1 if "build" in command.argv else 0
            return subprocess.CompletedProcess(command.argv, code, "", "undefined reference\n")

        result = legs.run_linux(self.context(answer))
        self.assertFalse(result.verdict.passed)
        self.assertIn("undefined reference", result.log)
        self.assertEqual(len(self.commands), 1)

    def run_app(self, ran):
        def answer(command):
            return subprocess.CompletedProcess(command.argv, 0, "built\n", "")

        def stream(command, stop_texts):
            if isinstance(ran, BaseException):
                raise ran
            return ran

        return legs.run_linux(self.context(answer, stream=stream))

    def removed_last(self):
        return self.commands[-1].argv[:3] == ("docker", "rm", "-f")

    def test_a_hung_application_fails_the_leg_and_keeps_its_output(self):
        result = self.run_app(tools.Streamed(logs.good_log("linux"), "limit"))
        self.assertFalse(result.verdict.passed)
        self.assertIn("limit", " ".join(result.verdict.problems))
        self.assertIn(logs.good_log("linux"), result.log)
        self.assertTrue(self.removed_last())

    def test_a_failed_application_fails_although_its_output_is_whole(self):
        result = self.run_app(tools.Streamed(logs.good_log("linux"), "exit", 134))
        self.assertIn("exit 134", " ".join(result.verdict.problems))

    def test_the_log_of_a_failed_application_does_not_pass_when_it_is_judged_again(self):
        for ran in (("limit", 0), ("exit", 134)):
            with self.subTest(ran=ran):
                result = self.run_app(tools.Streamed(logs.good_log("linux"), *ran))
                self.assertFalse(verdict.judge_spake2(result.log, "linux", logs.IDS).passed)

    def test_an_interrupted_application_leaves_no_container(self):
        with self.assertRaises(KeyboardInterrupt):
            self.run_app(KeyboardInterrupt())
        self.assertTrue(self.removed_last())

    def test_a_cache_without_setup_is_a_tool_error(self):
        leg = self.context(lambda command: subprocess.CompletedProcess(command.argv, 0, "", ""))
        leg.cache = self.cache / "empty"
        with self.assertRaises(tools.ToolError):
            legs.run_linux(leg)


def streaming(logs_by_variant, ended="stop-text"):
    """A streamer that answers by the flash image that is booted."""

    def stream(command, stop_texts):
        text = " ".join(command.argv)
        variant = "plain" if "plain.bin" in text else "qemu"
        kind = variant if "-icount" in command.argv or variant == "plain" else "wall"
        answer = logs_by_variant[kind]
        if isinstance(answer, BaseException):
            raise answer
        return tools.Streamed(answer, ended)

    return stream


def done_then(*lines):
    return "\n".join([*logs.good_lines(), logs.line("radio-attempt"), *lines]) + "\n"


PANIC = "Guru Meditation Error: Core  0 panic'ed (LoadStorePIFAddrError). Exception was unhandled."


class FirmwareLegTest(Sandbox):
    def setUp(self):
        super().setUp()
        self.rustup = self.repo.parent / "rustup"
        (self.rustup / "toolchains/esp/xtensa-esp32-elf-clang/esp-1/esp-clang/lib").mkdir(parents=True)

    def build(self, exits):
        def answer(command):
            code = 0
            if command.argv[0] == "cargo":
                code = exits["qemu" if "qemu" in command.argv else "plain"]
            return subprocess.CompletedProcess(command.argv, code, "", "compiler output\n")

        return legs.run_firmware(self.context(answer, rustup=self.rustup))

    def test_both_variants_are_built_locked_and_saved(self):
        result = self.build({"plain": 0, "qemu": 0})
        self.assertEqual(result.verdict.problems, ())
        builds = [c for c in self.commands if c.argv[0] == "cargo"]
        self.assertEqual(len(builds), 2)
        self.assertTrue(all("--locked" in c.argv and "--release" in c.argv for c in builds))
        saved = [c.argv[-1] for c in self.commands if c.argv[0] == "espflash"]
        self.assertEqual([Path(p).name for p in saved], ["plain.bin", "qemu.bin"])
        self.assertIn('"variant": "qemu"', result.log)

    def test_a_leg_that_fails_after_good_builds_leaves_no_good_build_record(self):
        site = self.cache / "espressif/python_env/env/lib/python3/site-packages"
        (site / "esptool-0.0.1.dist-info").mkdir(parents=True)
        result = self.build({"plain": 0, "qemu": 0})
        self.assertFalse(result.verdict.passed)
        with self.assertRaises(lines.BadLine):
            timing.builds(result.log)

    def test_a_failed_variant_fails_the_leg_and_is_recorded(self):
        result = self.build({"plain": 101, "qemu": 0})
        self.assertFalse(result.verdict.passed)
        self.assertEqual(timing.builds(result.log), {"plain": 101, "qemu": 0})


class QemuLegTest(Sandbox):
    def setUp(self):
        super().setUp()
        images = self.cache / "images"
        images.mkdir()
        for variant in ("plain", "qemu"):
            (images / f"{variant}.bin").write_bytes(b"flash")

    def run_leg(self, qemu, plain="calibration\n", ended="stop-text", wall=None):
        answers = {"qemu": qemu, "plain": plain, "wall": wall or done_then()}
        leg = self.context(
            lambda command: subprocess.CompletedProcess(command.argv, 0, "", ""),
            stream=streaming(answers, ended),
        )
        return legs.run_qemu(leg)

    def removed(self):
        return [c.argv[3] for c in self.commands if c.argv[:3] == ("docker", "rm", "-f")]

    def test_a_panic_after_done_still_passes(self):
        judged, plain, wall = self.run_leg(done_then(PANIC))
        self.assertTrue(judged.verdict.passed)
        self.assertTrue(wall.verdict.passed)
        self.assertEqual(verdict.radio_outcome(judged.log), "panic: LoadStorePIFAddrError")

    def test_a_hang_keeps_the_log_fails_and_removes_the_container(self):
        judged, _, _ = self.run_leg("calibration\n", ended="limit")
        self.assertFalse(judged.verdict.passed)
        self.assertIn("calibration", judged.log)
        self.assertTrue(any(name.startswith("veles-otp26-qemu-qemu-") for name in self.removed()))

    def test_the_plain_image_never_fails_the_leg(self):
        _, plain, _ = self.run_leg(done_then(), plain=PANIC, ended="limit")
        self.assertTrue(plain.verdict.passed)

    def test_an_interrupt_removes_the_containers(self):
        with self.assertRaises(KeyboardInterrupt):
            self.run_leg(KeyboardInterrupt())
        self.assertTrue(any(name.startswith("veles-otp26-qemu-qemu-") for name in self.removed()))

    def test_without_images_it_is_a_tool_error(self):
        (self.cache / "images/qemu.bin").unlink()
        with self.assertRaises(tools.ToolError):
            self.run_leg(done_then())

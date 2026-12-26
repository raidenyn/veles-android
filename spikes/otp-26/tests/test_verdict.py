import json
import unittest

from otp26.paths import REPO
from otp26.verdict import BLE_STEPS, expected_vectors, judge_ble, judge_spake2, radio_outcome
from tests import logs

CRYPTO = json.loads((REPO / "protocol/v1/fixtures/crypto.json").read_text())
PANIC = "Guru Meditation Error: Core  0 panic'ed (LoadStorePIFAddrError). Exception was unhandled."


def judge(lines, target="esp32s3"):
    return judge_spake2("\n".join(lines) + "\n", target, logs.IDS)


def without(lines, event):
    return [text for text in lines if f'"event": "{event}"' not in text]


class ExpectedVectorsTest(unittest.TestCase):
    def test_expected_vectors_match_the_fixture_file(self):
        ids = expected_vectors(CRYPTO)
        self.assertEqual(len(ids), 13)
        self.assertIn("rfc9382-p256-sha256-hkdf-hmac-server-client", ids)
        self.assertNotIn("veles-neg-sig-der", ids)


class Spake2Test(unittest.TestCase):
    def assert_fails(self, lines, cause, target="esp32s3"):
        verdict = judge(lines, target)
        self.assertFalse(verdict.passed)
        self.assertIn(cause, " | ".join(verdict.problems))

    def test_good_logs_pass_for_both_targets(self):
        for target in ("linux", "esp32s3"):
            with self.subTest(target=target):
                self.assertEqual(judge(logs.good_lines(target), target).problems, ())

    def test_noise_crlf_and_a_later_panic_do_not_change_the_verdict(self):
        noisy = "\r\n".join(["ets boot", *logs.good_lines(), PANIC, "@@otp26 {cut"]) + "\r\n"
        self.assertTrue(judge_spake2(noisy, "esp32s3", logs.IDS).passed)

    def test_boot_rules(self):
        good = logs.good_lines()
        self.assert_fails(good[1:], "boot")
        self.assert_fails([good[0], *good], "boot")
        self.assert_fails([logs.boot("linux"), *good[1:]], "target")

    def test_done_must_exist_and_follow_boot(self):
        good = logs.good_lines()
        self.assert_fails(good[:-1], "done")
        self.assert_fails([good[-1], *good[:-1]], "boot")

    def test_vector_rules(self):
        good = logs.good_lines()
        rest = without(good, "vector")
        head, tail = rest[:1], rest[1:]
        ids = sorted(logs.IDS)
        self.assert_fails([*head, *logs.vectors(ids[1:]), *tail], "missing")
        self.assert_fails([*head, *logs.vectors(), *logs.vectors(ids[:1]), *tail], "repeated")
        self.assert_fails([*head, *logs.vectors([*ids, "other"]), *tail], "unknown")
        self.assert_fails([*head, *logs.vectors(result="fail"), *tail], "failed vector")

    def test_done_counts_must_match(self):
        self.assert_fails([*logs.good_lines()[:-1], logs.done(passed=2, failed=1)], "count")

    def test_needs_five_samples_and_one_memory_line(self):
        good = logs.good_lines()
        short = [*without(without(good, "timing"), "done"), *logs.timings(4), logs.done()]
        self.assert_fails(short, "samples")
        self.assert_fails(without(good, "memory"), "memory")

    def test_firmware_needs_ble_linked_before_done(self):
        self.assert_fails(without(logs.good_lines(), "ble-linked"), "ble-linked")

    def test_panic_before_done_fails(self):
        good = logs.good_lines()
        self.assert_fails([*good[:-1], PANIC, good[-1]], "panic")

    def test_a_cut_line_fails(self):
        good = logs.good_lines()
        self.assert_fails([good[0], good[1][:20], *good[1:]], "line")


class BleTest(unittest.TestCase):
    def test_good_trace_passes_and_log_text_is_ignored(self):
        self.assertEqual(judge_ble("HCI noise\n" + logs.ble_trace()).problems, ())

    def test_each_missing_step_fails(self):
        steps = logs.ble_steps()
        self.assertEqual(tuple(s["step"] for s in steps), BLE_STEPS)
        for i, step in enumerate(steps):
            with self.subTest(step=step["step"]):
                self.assertFalse(judge_ble(logs.ble_trace(steps[:i] + steps[i + 1 :])).passed)

    def test_exchanged_steps_fail(self):
        steps = logs.ble_steps()
        steps[1], steps[2] = steps[2], steps[1]
        self.assertFalse(judge_ble(logs.ble_trace(steps)).passed)

    def test_mtu_boundary(self):
        for value, passed in ((184, False), (185, True)):
            steps = logs.ble_steps()
            steps[3]["value"] = value
            with self.subTest(mtu=value):
                self.assertEqual(judge_ble(logs.ble_trace(steps)).passed, passed)

    def test_a_different_payload_fails(self):
        for i in (6, 7):
            steps = logs.ble_steps()
            steps[i] = {**steps[i], "received": "cd" * 32}
            with self.subTest(step=steps[i]["step"]):
                self.assertFalse(judge_ble(logs.ble_trace(steps)).passed)

    def test_a_cut_trace_line_fails(self):
        self.assertFalse(judge_ble(logs.ble_trace() + '{"step": "fo\n').passed)


class RadioTest(unittest.TestCase):
    def test_outcomes(self):
        head = logs.done() + "\n" + logs.line("radio-attempt") + "\n"
        self.assertEqual(radio_outcome(head + logs.line("radio-up") + "\n"), "radio-up")
        self.assertEqual(radio_outcome(head + PANIC + "\n"), "panic: LoadStorePIFAddrError")
        self.assertEqual(radio_outcome(head), "no result")

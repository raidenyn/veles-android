import json
import unittest

from otp27.trace import FIELDS, ORDER, Trace, Verdict, judge_run

from tests.logs import good_run, lines, records

BAD = {
    "booted": [{"api": 35}, {"api": True}],
    "connected": [{"mtu": 184}],
    "wrong-code": [{"failed": False}, {"client_peers": 1}, {"client_peers": False}, {"phone_peer": True}],
    "enrolled": [{"client": "active_activation_pending"}, {"phone": "COMMITTED_WAITING_ACK"},
                 {"same_fingerprint": False}, {"same_fingerprint": 1}, {"ended_by": "timeout"}],
    "session": [{"class": "ACTIVATION_RECOVERY"}, {"mtu": 185}, {"prefix_changed": True}],
    "session2": [{"prefix_changed": False}, {"prefix_changed": None}, {"mtu": 517}, {"class": "FULL_PENDING_PEER"}],
    "pulled": [{"count": 4}, {"same_events": False}, {"fragments": 1}],
    "pushed": [{"same_event": False}, {"lifetime": 0}, {"lifetime": 601}],
    "acked": [{"phone_logged": False}],
    "revoked": [{"phone_logged": False}],
    "rejected": [{"frame_type": 7}, {"protected_records": 1}, {"closed": False}],
}


class JudgeTest(unittest.TestCase):
    def test_good_run_passes(self):
        self.assertEqual(judge_run(good_run()), Verdict(True, ()))

    def test_both_ends_of_the_link_may_end_enrollment(self):
        self.assertTrue(judge_run(good_run(enrolled={"ended_by": "phone"})).passed)

    def test_each_wrong_value_fails_and_names_the_step(self):
        for step, changes in BAD.items():
            for change in changes:
                with self.subTest(step=step, change=change):
                    verdict = judge_run(good_run(**{step: change}))
                    self.assertFalse(verdict.passed)
                    self.assertIn(step.removesuffix("2"), " ".join(verdict.problems))

    def test_missing_repeated_swapped_and_malformed_lines_fail(self):
        good = records()
        for index in range(len(good)):
            for name, altered in (
                ("dropped", good[:index] + good[index + 1:]),
                ("doubled", good[:index + 1] + good[index:]),
                ("swapped", good[:index] + good[index:index + 2][::-1] + good[index + 2:]),
            ):
                if altered == good:
                    continue
                with self.subTest(index=index, name=name):
                    self.assertFalse(judge_run(lines(altered)).passed)
            with self.subTest(index=index, name="cut"):
                text = good_run().splitlines()
                text[index] = text[index][: len(text[index]) // 2]
                self.assertFalse(judge_run("\n".join(text)).passed)

    def test_extra_or_missing_field_fails(self):
        self.assertFalse(judge_run(good_run(sharing={"x": 1})).passed)
        short = records()
        del short[0]["seconds"]
        self.assertFalse(judge_run(lines(short)).passed)

    def test_a_non_object_line_fails(self):
        self.assertFalse(judge_run("[1]\n" + good_run()).passed)

    def test_failed_line_fails(self):
        text = lines(records()[:3] + [{"step": "failed", "ms": 40, "at": "wrong-code", "error": "x"}])
        verdict = judge_run(text)
        self.assertFalse(verdict.passed)
        self.assertIn("wrong-code", " ".join(verdict.problems))

    def test_falling_ms_fails(self):
        self.assertFalse(judge_run(good_run(done={"ms": 1})).passed)

    def test_the_order_holds_thirteen_names(self):
        self.assertEqual(len(ORDER), 13)
        self.assertEqual(ORDER.count("session"), 2)
        self.assertEqual(set(ORDER), set(FIELDS))


class Clock:
    def __init__(self):
        self.now = 5.0

    def __call__(self):
        return self.now


class TraceTest(unittest.TestCase):
    def setUp(self):
        self.written = []
        self.clock = Clock()
        self.trace = Trace(self.written.append, self.clock)

    def test_step_writes_one_line_with_elapsed_ms(self):
        self.clock.now = 5.25
        self.trace.step("booted", api=36, seconds=3)
        self.assertEqual(json.loads(self.written[0]), {"step": "booted", "ms": 250, "api": 36, "seconds": 3})
        self.assertTrue(self.written[0].endswith("\n"))

    def test_failed_writes_the_step_and_the_error(self):
        self.trace.failed("pulled", "boom")
        self.assertEqual(json.loads(self.written[0]), {"step": "failed", "ms": 0, "at": "pulled", "error": "boom"})

    def test_unknown_field_is_refused(self):
        with self.assertRaises(ValueError):
            self.trace.step("enrolled", client="active", phone="ACTIVE", same_fingerprint=True,
                            ended_by="client", code="123456")

    def test_unknown_step_and_missing_field_are_refused(self):
        with self.assertRaises(ValueError):
            self.trace.step("nothing")
        with self.assertRaises(ValueError):
            self.trace.step("booted", api=36)
        self.assertEqual(self.written, [])

"""Tests of the locked phone rules (OTP-20). Every time is a supplied number; nothing waits."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import gate_c_timing  # noqa: E402

MINUTE = 60_000
START = 5_000_000


def at(minutes):
    return START + int(minutes * MINUTE)


GOOD = {
    "start": START,
    "states": [{"at": at(minute), "unlocked": False} for minute in range(0, 24)],
    "event": {"received": at(20), "expires": at(30)},
    "pulls": [{"at": at(22), "result": "blocked"}, {"at": at(24.5), "result": "event"}],
    "pushes": [],
    "unlock": at(24),
    "retrieved": at(24.5),
    "gone": {"phone": at(30.5), "page": at(30.5)},
}


class JudgeTest(unittest.TestCase):
    def failing(self, change):
        run = copy.deepcopy(GOOD)
        change(run)
        problems = gate_c_timing.judge(run)
        self.assertEqual(len(problems), 1, problems)
        return problems[0]

    def test_good_run(self):
        self.assertEqual(gate_c_timing.judge(GOOD), [])

    def test_unlocked_before_the_unlock(self):
        self.assertIn("unlocked before", self.failing(lambda run: run["states"][3].update(unlocked=True)))

    def test_gap_between_states(self):
        for removed in ([5], [0, 1], [22, 23]):
            def change(run, removed=removed):
                run["states"] = [state for index, state in enumerate(run["states"]) if index not in removed]

            self.assertIn("90 s", self.failing(change), removed)

    def test_event_outside_minute_20(self):
        for minutes in (18 + 59 / 60, 21 + 1 / 60):
            def change(run, minutes=minutes):
                run["event"] = {"received": at(minutes), "expires": at(minutes + 10)}
                run["gone"] = {"phone": at(32), "page": at(32)}

            self.assertIn("minute 20", self.failing(change), minutes)

    def test_no_blocked_pull_between_event_and_unlock(self):
        for minutes in (19, 25):
            def change(run, minutes=minutes):
                run["pulls"][0]["at"] = at(minutes)

            self.assertIn("blocked pull", self.failing(change), minutes)

    def test_push_before_the_retrieval(self):
        self.assertIn("push", self.failing(lambda run: run["pushes"].append({"at": at(21)})))

    def test_push_after_the_retrieval(self):
        run = copy.deepcopy(GOOD)
        run["pushes"] = [{"at": at(25)}]
        self.assertEqual(gate_c_timing.judge(run), [])

    def test_retrieval_before_the_unlock(self):
        self.assertIn("before the unlock", self.failing(lambda run: run.update(retrieved=at(23.5))))

    def test_retrieval_after_the_expiry(self):
        self.assertIn("after the expiry", self.failing(lambda run: run.update(retrieved=at(30))))

    def test_lifetime(self):
        self.assertIn("600 s", self.failing(lambda run: run["event"].update(expires=at(29.9))))

    def test_not_gone(self):
        for name in ("phone", "page"):
            self.assertIn(name, self.failing(lambda run, name=name: run["gone"].update({name: at(29)})))

    def test_missing_or_wrong_field(self):
        for name in GOOD:
            run = copy.deepcopy(GOOD)
            del run[name]
            self.assertEqual(gate_c_timing.judge(run), ["missing or wrong field"], name)
        for name, value in (("unlock", True), ("states", []), ("event", {"received": 1}), ("pulls", "blocked")):
            run = copy.deepcopy(GOOD)
            run[name] = value
            self.assertEqual(gate_c_timing.judge(run), ["missing or wrong field"], name)


def seconds(value):
    return START + int(value * 1_000)


SHORT = {
    "start": START,
    "states": [{"at": seconds(second), "unlocked": False} for second in range(0, 40, 10)],
    "event": {"received": seconds(10), "expires": seconds(100)},
    "pulls": [{"at": seconds(20), "result": "blocked"}, {"at": seconds(43), "result": "event"}],
    "pushes": [],
    "unlock": seconds(40),
    "retrieved": seconds(43),
    "gone": {"phone": seconds(113), "page": seconds(113)},
}
OPTIONS = ["--event-at", "10", "--lifetime", "90"]


class MainTest(unittest.TestCase):
    def run_main(self, text, options=()):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "run.json")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(text)
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                code = gate_c_timing.main([path, *options])
        return code, output.getvalue()

    def test_exit_codes(self):
        self.assertEqual(self.run_main(json.dumps(GOOD)), (0, "locked phone run: pass\n"))
        code, output = self.run_main(json.dumps(dict(GOOD, pushes=[{"at": START}])))
        self.assertEqual(code, 1)
        self.assertIn("push", output)
        self.assertEqual(self.run_main("not json")[0], 1)


    def test_a_short_run_fails_without_its_options(self):
        code, output = self.run_main(json.dumps(SHORT))
        self.assertEqual(code, 1)
        self.assertIn("the event did not arrive at minute 20 within 1 minute", output)
        self.assertIn("the lifetime of the event is not 600 s", output)

    def test_a_short_run_passes_with_its_options_and_says_so(self):
        self.assertEqual(
            self.run_main(json.dumps(SHORT), OPTIONS),
            (0, "locked phone run: pass (short run: event at 10 s, lifetime 90 s)\n"),
        )

    def test_one_option_alone_is_the_usage(self):
        for options in (OPTIONS[:2], OPTIONS[2:], ["--event-at", "soon", "--lifetime", "90"]):
            code, output = self.run_main(json.dumps(SHORT), options)
            self.assertEqual(code, 1, options)
            self.assertIn("usage:", output, options)


if __name__ == "__main__":
    unittest.main()

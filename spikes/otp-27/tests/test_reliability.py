import contextlib
import json
import unittest

from otp27.reliability import figures, measure, recommend


def log(boots=3, runs=5, failed=(), dead_boot=None):
    lines = []
    for boot in range(1, boots + 1):
        lines.append({"boot": boot, "seconds": 30 + boot, "ok": boot != dead_boot})
        for run in range(1, runs + 1):
            step = "booted" if boot == dead_boot else ("pulled" if (boot, run) in failed else None)
            lines.append({"boot": boot, "run": run, "passed": step is None, "seconds": 10 + run, "failed_step": step})
    return "".join(json.dumps(line) + "\n" for line in lines)


class FiguresTest(unittest.TestCase):
    def test_counts_and_durations(self):
        found = figures(log(failed=((1, 2), (2, 3))))
        self.assertEqual((found["boots"], found["runs"], found["passed"]), (3, 15, 13))
        self.assertEqual(found["failed_steps"], {"pulled": 2})
        self.assertEqual(found["boot_seconds"], {"median": 32, "min": 31, "max": 33})
        self.assertEqual(found["run_seconds"], {"median": 13, "min": 11, "max": 15})

    def test_failed_boot_counts_all_its_runs(self):
        found = figures(log(dead_boot=2))
        self.assertEqual((found["passed"], found["runs"], found["failed_steps"]), (10, 15, {"booted": 5}))

    def test_empty_log(self):
        self.assertEqual(figures("")["run_seconds"], None)

    def test_malformed_log_is_refused(self):
        for text in ("nonsense\n", "[1]\n", '{"boot":1}\n'):
            with self.subTest(text=text), self.assertRaises(ValueError):
                figures(text)


class RecommendTest(unittest.TestCase):
    def test_recommendations(self):
        for passed, total, boots, run_ok, expected in (
            (15, 15, 3, True, "ADOPT"), (14, 15, 3, True, "ADOPT WITH LIMITS"),
            (13, 15, 3, True, "ADOPT WITH LIMITS"), (12, 15, 3, True, "DO NOT ADOPT"),
            (15, 15, 3, False, "DO NOT ADOPT"), (10, 10, 2, True, "DO NOT ADOPT"),
            (15, 15, 2, True, "DO NOT ADOPT"), (26, 30, 3, True, "ADOPT WITH LIMITS"),
            (25, 30, 3, True, "DO NOT ADOPT"),
        ):
            with self.subTest(passed=passed, total=total, boots=boots, run_ok=run_ok):
                found = {"passed": passed, "runs": total, "boots": boots}
                self.assertEqual(recommend(run_ok, found), expected)


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


class Boots:
    """A fake emulator: entering it takes 30 s, a run 10 s; chosen boots and runs fail."""

    def __init__(self, clock, dead=(), failing=()):
        self.clock, self.dead, self.failing = clock, dead, failing
        self.boots = self.runs = 0
        self.stopped = 0

    @contextlib.contextmanager
    def boot(self):
        self.boots += 1
        self.clock.now += 30
        if self.boots in self.dead:
            raise RuntimeError("no boot")
        try:
            yield self.boots
        finally:
            self.stopped += 1

    def play(self, machine):
        self.runs += 1
        self.clock.now += 10
        return (False, "pulled") if self.runs in self.failing else (True, None)


class MeasureTest(unittest.TestCase):
    def measured(self, **settings):
        clock, lines = Clock(), []
        boots = Boots(clock, **settings)
        measure(3, 5, boots.boot, boots.play, lines.append, clock)
        return boots, figures("".join(lines))

    def test_fifteen_runs_with_durations_from_the_clock(self):
        boots, found = self.measured()
        self.assertEqual((found["boots"], found["runs"], found["passed"], boots.stopped), (3, 15, 15, 3))
        self.assertEqual(found["boot_seconds"], {"median": 30, "min": 30, "max": 30})
        self.assertEqual(found["run_seconds"], {"median": 10, "min": 10, "max": 10})

    def test_a_failed_run_is_recorded_once_and_the_next_one_starts(self):
        boots, found = self.measured(failing=(2,))
        self.assertEqual((boots.runs, found["passed"], found["failed_steps"]), (15, 14, {"pulled": 1}))

    def test_a_failed_boot_counts_its_runs_as_failed(self):
        boots, found = self.measured(dead=(2,))
        self.assertEqual((found["passed"], found["runs"], found["failed_steps"]), (10, 15, {"booted": 5}))
        self.assertEqual(boots.runs, 10)

    def test_an_interrupt_is_not_a_failed_boot(self):
        def play(machine):
            raise KeyboardInterrupt

        boots = Boots(Clock())
        with self.assertRaises(KeyboardInterrupt):
            measure(1, 1, boots.boot, play, lambda line: None, Clock())
        self.assertEqual(boots.stopped, 1)

import json
import unittest

from otp27.reliability import figures, recommend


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

import pathlib
import subprocess
import sys
import threading
import unittest

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import baseline  # noqa: E402
import measure  # noqa: E402
from baseline import Exemption, InputError, Result  # noqa: E402
from ratchet import Score  # noqa: E402

CONFIG = baseline.load_config(FOLDER)


class Fake:
    """An adapter that records its calls and scores every file 1."""

    def __init__(self, drop=None, error=None, wait=None):
        self.calls, self.drop, self.error, self.wait = [], drop, error, wait

    def __call__(self, folder, files, box, run, named):
        self.calls.append((list(files), sorted(named)))
        if self.wait:
            self.wait.wait(timeout=30)
        if self.error:
            raise InputError(self.error)
        covered = [f for f in files if f != self.drop]
        return Result(
            [Score(f, "f", 1, 1) for f in covered], [Exemption(f, 1, "x") for f in covered], covered
        )


def measured(head, base=None, adapters=None, named=()):
    return measure.measure_all(head, base or {}, CONFIG, None, None, set(named), adapters=adapters)


class MeasureTest(unittest.TestCase):
    def test_only_present_languages(self):
        kotlin, python = Fake(), Fake()
        measured({"a.py": b"x"}, adapters={"kotlin": kotlin, "python": python})
        self.assertEqual(kotlin.calls, [])
        self.assertEqual(len(python.calls), 1)

    def test_nothing_to_measure(self):
        python = Fake()
        answer = measured({}, adapters={"python": python})
        self.assertEqual((python.calls, answer.head, answer.base), ([], [], []))

    def test_head_and_base(self):
        python = Fake()
        answer = measured({"a.py": b"x", "b.py": b"y"}, {"a.py": b"x", "b.py": b"z"}, {"python": python}, {"b.py"})
        self.assertEqual(python.calls, [(["base/b.py", "head/a.py", "head/b.py"], ["base/b.py", "head/b.py"])])
        self.assertEqual([s.path for s in answer.head], ["a.py", "b.py"])
        self.assertEqual(sorted(s.path for s in answer.base), ["a.py", "b.py"])
        self.assertEqual([e.path for e in answer.exemptions], ["a.py", "b.py"])

    def test_missing_file(self):
        with self.assertRaisesRegex(InputError, "a.py"):
            measured({"a.py": b"x"}, adapters={"python": Fake(drop="head/a.py")})

    def test_two_failures_are_both_reported(self):
        adapters = {"python": Fake(error="one"), "rust": Fake(error="two")}
        with self.assertRaisesRegex(InputError, "one.*two"):
            measured({"a.py": b"x", "a.rs": b"y"}, adapters=adapters)

    def test_adapters_run_at_the_same_time(self):
        barrier = threading.Barrier(2)
        adapters = {"python": Fake(wait=barrier), "rust": Fake(wait=barrier)}
        answer = measured({"a.py": b"x", "a.rs": b"y"}, adapters=adapters)
        self.assertEqual(len(answer.head), 2)


class DeadlineTest(unittest.TestCase):
    def test_left(self):
        now = [0.0]
        deadline = measure.Deadline(120, lambda: now[0])
        now[0] = 119.0
        self.assertEqual(deadline.left(), 1.0)
        now[0] = 120.0
        with self.assertRaisesRegex(InputError, "time limit of 120 s"):
            deadline.left()

    def test_runner_kills_the_group(self):
        killed = []

        class Slow:
            pid = 7

            def communicate(self, input=None, timeout=None):
                if timeout is not None:
                    raise subprocess.TimeoutExpired("x", timeout)
                return b"", b""

        deadline = measure.Deadline(120, lambda: 0.0)
        run = measure.runner(deadline, popen=lambda *a, **k: Slow(), killpg=lambda pid, sig: killed.append(pid))
        with self.assertRaisesRegex(InputError, "time limit of 120 s"):
            run(["x"])
        self.assertEqual(killed, [7])

    def test_runner_result(self):
        run = measure.runner(measure.Deadline(120, lambda: 0.0))
        self.assertEqual(run([sys.executable, "-c", "print('a')"]), (0, "a\n", ""))


if __name__ == "__main__":
    unittest.main()

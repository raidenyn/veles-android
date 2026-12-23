"""The verify gate's commands: the turn-end task gate and the push check."""
import io
import subprocess
import os
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from unittest import mock

TESTS = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(TESTS)
sys.path.insert(0, SCRIPTS)

import verify_gate  # noqa: E402


class Main(unittest.TestCase):
    def test_every_trigger_runs_the_task_gate(self):
        fake = mock.Mock()
        for env in ({"VERIFY_TRIGGER": "task"}, {"VERIFY_TRIGGER": "turn-end"}, {},
                    # The gate no longer reacts to an edit; the trigger has no special mode.
                    {"VERIFY_TRIGGER": "edit", "VERIFY_FILE": "a.py"}):
            with mock.patch.dict(os.environ, env), \
                    mock.patch.object(verify_gate, "load_verify", return_value=fake), \
                    mock.patch.object(verify_gate, "level_timeout_seconds", side_effect={"turn-end": 67}.get), \
                    mock.patch.object(verify_gate, "full_run", return_value=0) as run:
                self.assertEqual(verify_gate.main([]), 0)
            run.assert_called_once_with(fake, fake.real_context.return_value, 7)

    def test_push_gets_what_the_level_leaves_after_the_turn_end_command(self):
        fake = mock.Mock()
        limits = {"turn-end": 1740, "task-end": 3600}
        with mock.patch.object(verify_gate, "load_verify", return_value=fake), \
                mock.patch.object(verify_gate, "level_timeout_seconds", side_effect=limits.get), \
                mock.patch.object(verify_gate, "push_run", return_value=1) as run:
            self.assertEqual(verify_gate.main(["--push"]), 1)
        run.assert_called_once_with(fake, fake.real_context.return_value, 1800)

    def test_an_unknown_argument_exits_2(self):
        for argv in (["--pull"], ["--push", "x"], ["task-end"]):
            err = io.StringIO()
            with mock.patch.object(verify_gate, "load_verify") as load, redirect_stderr(err):
                self.assertEqual(verify_gate.main(argv), 2, argv)
            load.assert_not_called()
            self.assertIn("usage:", err.getvalue())


class Outcome:
    def __init__(self, contended=False, errors=(), selection=None, incomplete=False, steps=()):
        self.contended = contended
        self.errors = list(errors)
        self.results = {}
        self.selection = selection
        self.incomplete = incomplete
        self.steps = list(steps)


STEPS = [{"id": "n.first", "status": "ok"}, {"id": "n.slow", "status": "timeout"},
         {"id": "n.after", "status": "not_reached"}]
CONTENDED = "verification already running"
ORPHANS = "a previous verification's process group could not be stopped"


class FakeVerify:
    """`run_gate` answers from a list of outcomes; the rest is what `full_run` reads."""

    TableError = ValueError
    CONTENTION = CONTENDED

    def __init__(self, outcomes, code=0):
        self.outcomes = list(outcomes)
        self.calls = []
        self.code = code
        self.components = mock.Mock()
        self.load_table = mock.Mock(return_value="table")

    def run_gate(self, gate, base, ctx, table, cmap, use_passes=False):
        self.calls.append((gate, base, use_passes, ctx.deadline))
        return self.outcomes.pop(0)

    def render(self, results, errors):
        return "node: PASS"

    def exit_code(self, results, errors):
        return self.code

    @staticmethod
    def _step_progress(steps):
        return "steps: " + "; ".join("%(id)s %(status)s" % step for step in steps)


class Ctx:
    """An injected clock that moves only when `wait.sleep` is called."""

    def __init__(self):
        self.repo = "/r"
        self.now = 1000.0
        self.lines = []
        self.deadline = None
        self.clock = mock.Mock(now=lambda: self.now)
        self.wait = mock.Mock(sleep=self.sleep)
        self.log = self.lines.append

    def sleep(self, seconds):
        self.now += seconds


class FullRun(unittest.TestCase):
    def run_full(self, fake, ctx, budget=100):
        return verify_gate.full_run(fake, ctx, budget)

    def test_it_reads_remembered_passes_under_a_deadline(self):
        # Spec "The verify gate has two levels": on a clean and on a dirty tree alike.
        fake, ctx = FakeVerify([Outcome()], code=1), Ctx()
        with mock.patch.object(verify_gate, "checkout_refusal") as clean:
            self.assertEqual(self.run_full(fake, ctx), 1)
        self.assertEqual(fake.calls, [("task", None, True, 1100.0)])
        self.assertEqual(ctx.lines, ["node: PASS"])
        clean.assert_not_called()

    def test_a_held_lock_is_waited_for_then_runs(self):
        busy = Outcome(contended=True, errors=[CONTENDED])
        fake, ctx = FakeVerify([busy, busy, Outcome()]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 0)
        self.assertEqual(len(fake.calls), 3)
        self.assertEqual(ctx.now, 1000.0 + 2 * verify_gate.POLL_SECONDS)

    def test_the_tree_is_read_again_after_the_wait(self):
        # `run_gate` reads the changes itself, so a second call after the wait is a fresh read.
        fake, ctx = FakeVerify([Outcome(contended=True, errors=[CONTENDED]), Outcome()]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 0)
        self.assertEqual(fake.calls, [("task", None, True, 1100.0)] * 2)

    def test_the_wait_takes_at_most_half_of_the_budget(self):
        busy = [Outcome(contended=True, errors=[CONTENDED]) for _ in range(100)]
        fake, ctx = FakeVerify(busy), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 2)
        half = 50.0
        self.assertLessEqual(ctx.now - 1000.0, half + verify_gate.POLL_SECONDS)
        self.assertGreaterEqual(ctx.now - 1000.0, half)
        self.assertEqual(ctx.lines, ["verify: " + CONTENDED])

    def test_an_orphan_that_cannot_be_stopped_is_not_waited_for(self):
        fake, ctx = FakeVerify([Outcome(contended=True, errors=[ORPHANS])]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 2)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual(ctx.now, 1000.0)
        self.assertEqual(ctx.lines, ["verify: " + ORPHANS])

    def test_a_run_cut_short_by_its_deadline_fails(self):
        fake, ctx = FakeVerify([Outcome(incomplete=True)]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 2)
        self.assertIn("stopped at its deadline", ctx.lines[-1])

    def test_a_failure_wins_over_an_incomplete_run(self):
        fake, ctx = FakeVerify([Outcome(incomplete=True)], code=1), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 1)

    def test_a_timeout_names_the_steps(self):
        fake, ctx = FakeVerify([Outcome(incomplete=True, steps=STEPS)], code=1), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 1)
        self.assertEqual(ctx.lines[-1], "steps: n.first ok; n.slow timeout; n.after not_reached")

    def test_a_complete_run_prints_no_steps(self):
        fake, ctx = FakeVerify([Outcome(steps=STEPS[:1])]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 0)
        self.assertEqual(ctx.lines, ["node: PASS"])

    def test_nothing_changed_passes_with_its_line(self):
        fake, ctx = FakeVerify([Outcome(selection=mock.Mock(files=[], base="abc"))]), Ctx()
        self.assertEqual(self.run_full(fake, ctx), 0)
        self.assertEqual(ctx.lines, ["verify: nothing changed against abc"])

    def test_an_invalid_table_fails(self):
        fake, ctx = FakeVerify([]), Ctx()
        fake.load_table.side_effect = ValueError("bad table")
        self.assertEqual(self.run_full(fake, ctx), 2)
        self.assertEqual(ctx.lines, ["verify: bad table"])


class PushRun(unittest.TestCase):
    def push(self, fake, ctx, budget=100, refusal=lambda repo: None):
        return verify_gate.push_run(fake, ctx, budget, refusal=refusal)

    def test_a_dirty_checkout_is_refused_before_any_run(self):
        fake, ctx = FakeVerify([]), Ctx()
        self.assertEqual(self.push(fake, ctx, refusal=lambda repo: verify_gate.DIRTY), 2)
        self.assertEqual(ctx.lines, [
            "verify: the push check needs a clean checkout; commit or remove the changes, then run it again"])
        self.assertEqual(ctx.lines, [verify_gate.DIRTY])
        self.assertEqual(fake.calls, [])

    def test_a_clean_checkout_runs_without_remembered_passes(self):
        fake, ctx = FakeVerify([Outcome()]), Ctx()
        self.assertEqual(self.push(fake, ctx), 0)
        self.assertEqual(fake.calls, [("task", None, False, 1100.0)])

    def test_a_tree_that_becomes_dirty_during_the_wait_is_refused(self):
        states = iter([None, verify_gate.DIRTY])
        fake, ctx = FakeVerify([Outcome(contended=True, errors=[CONTENDED])]), Ctx()
        self.assertEqual(self.push(fake, ctx, refusal=lambda repo: next(states)), 2)
        self.assertEqual(ctx.lines, [verify_gate.DIRTY])
        self.assertEqual(len(fake.calls), 1)

    def test_a_lock_held_past_half_of_the_budget_fails(self):
        fake, ctx = FakeVerify([Outcome(contended=True, errors=[CONTENDED]) for _ in range(100)]), Ctx()
        self.assertEqual(self.push(fake, ctx), 2)
        self.assertEqual(ctx.lines, ["verify: " + CONTENDED])
        self.assertLessEqual(ctx.now - 1000.0, 50 + verify_gate.POLL_SECONDS)

    def test_a_run_cut_short_fails(self):
        fake, ctx = FakeVerify([Outcome(incomplete=True, steps=STEPS)]), Ctx()
        self.assertEqual(self.push(fake, ctx), 2)
        self.assertIn("n.after not_reached", "\n".join(ctx.lines))

    def test_an_unexpected_not_run_fails(self):
        fake, ctx = FakeVerify([Outcome()], code=2), Ctx()
        self.assertEqual(self.push(fake, ctx), 2)

    def test_a_failure_returns_1(self):
        fake, ctx = FakeVerify([Outcome()], code=1), Ctx()
        self.assertEqual(self.push(fake, ctx), 1)


class Settings(unittest.TestCase):
    def write(self, text):
        handle = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        self.addCleanup(os.unlink, handle.name)
        handle.write(text)
        handle.close()
        return handle.name

    def test_level_timeouts_are_read(self):
        path = self.write('{"verify-gate": {"gates": {"turn-end": {"timeoutSeconds": 5}, "task-end": {"timeoutSeconds": 9}}}}')
        self.assertEqual(verify_gate.level_timeout_seconds("turn-end", path), 5)
        self.assertEqual(verify_gate.level_timeout_seconds("task-end", path), 9)

    def test_level_timeouts_fall_back_to_the_defaults(self):
        level = '{"verify-gate": {"gates": {"turn-end": {"timeoutSeconds": %s}, "task-end": []}}}'
        paths = [self.write(text) for text in
                 ("{bad", "[]", "{}", '{"verify-gate": {"timeoutSeconds": 5}}', '{"verify-gate": {"gates": {}}}')
                 + tuple(level % value for value in ("0", "-1", "true", '"x"', "null"))]
        for path in paths + ["/nonexistent/harness.json"]:
            self.assertEqual(verify_gate.level_timeout_seconds("turn-end", path), 1740)
            self.assertEqual(verify_gate.level_timeout_seconds("task-end", path), 3600)

    def test_checkout_refusal_with_odd_names(self):
        for name in ("a b.txt", "\u00e4.txt"):
            repo = tempfile.mkdtemp()
            self.addCleanup(shutil.rmtree, repo)
            subprocess.run(["git", "init", "-q", repo], check=True)
            with open(os.path.join(repo, name), "w"):
                pass
            self.assertEqual(verify_gate.checkout_refusal(repo), verify_gate.DIRTY, name)

    def test_checkout_refusal_ignores_a_setting_that_hides_untracked_files(self):
        repo = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, repo)
        subprocess.run(["git", "init", "-q", repo], check=True)
        subprocess.run(["git", "config", "status.showUntrackedFiles", "no"], cwd=repo, check=True)
        with open(os.path.join(repo, "a.txt"), "w"):
            pass
        self.assertEqual(verify_gate.checkout_refusal(repo), verify_gate.DIRTY)

    def test_a_status_that_fails_is_refused_with_its_own_reason(self):
        plain = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, plain)
        with mock.patch.dict(os.environ, {"GIT_CEILING_DIRECTORIES": os.path.dirname(plain)}):
            refusal = verify_gate.checkout_refusal(plain)
        self.assertTrue(refusal.startswith("verify: the push check cannot read `git status`: "), refusal)
        self.assertIn("not a git repository", refusal)
        with mock.patch.object(verify_gate.subprocess, "run", side_effect=FileNotFoundError("git")):
            self.assertEqual(verify_gate.checkout_refusal(plain),
                             "verify: the push check cannot read `git status`: git")

    def test_checkout_refusal_reads_git_status(self):
        repo = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, repo)
        subprocess.run(["git", "init", "-q", repo], check=True)
        self.assertIsNone(verify_gate.checkout_refusal(repo))
        with open(os.path.join(repo, "a.txt"), "w") as handle:
            handle.write("x\n")
        self.assertEqual(verify_gate.checkout_refusal(repo), verify_gate.DIRTY)


class RealModule(unittest.TestCase):
    def test_the_real_verify_module_has_what_full_run_uses(self):
        verify = verify_gate.load_verify()
        for name in ("run_gate", "render", "exit_code", "load_table", "real_context", "TableError",
                     "CONTENTION", "ORPHAN_CONTENTION", "_step_progress"):
            self.assertTrue(hasattr(verify, name), name)
        self.assertTrue(hasattr(verify.components, "load_map"))
        self.assertIn("use_passes", verify.run_gate.__code__.co_varnames)
        self.assertIn("incomplete", verify.RunOutcome.__dataclass_fields__)
        self.assertIn("steps", verify.RunOutcome.__dataclass_fields__)
        self.assertNotEqual(verify.CONTENTION, verify.ORPHAN_CONTENTION)


if __name__ == "__main__":
    unittest.main()

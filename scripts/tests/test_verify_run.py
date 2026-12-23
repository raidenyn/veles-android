"""The runner, the run lock, orphan cleanup and the report (design D9, D10).

Every case injects the clock, the wait, the process API and the git reader; the filesystem
cases use a temporary directory. Nothing sleeps, reads the wall clock or spawns a command:
`FakeProcesses` is the process API, and the runner's signals, grace and reaping are recorded there
instead of hitting the operating system.

The fake process API's shape proves the TERM/grace/KILL sequence: `FakeProcesses.spawn` hands
back a `FakeProcess` whose `poll` keeps returning None until it is signalled; `signal_group`
records the signal *and* the fake clock's ticks at that moment, so the test can assert the ten
seconds between SIGTERM and SIGKILL, and `FakeProcess.wait` records the reap.
"""
import json
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

TESTS = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(TESTS)
REPO = os.path.dirname(SCRIPTS)
sys.path.insert(0, SCRIPTS)
sys.path.insert(0, TESTS)

import verify  # noqa: E402
from verify import (  # noqa: E402
    NodeResult,
    Outcome,
    RunLock,
    Runner,
    cleanup_orphans,
    exit_code,
    load_table,
    main,
    prune_runs,
    render,
    run_gate,
    step_cutoff,
    write_last_run,
)
from verifyfake import (  # noqa: E402
    FakeClock,
    FakeFs,
    FakeGit,
    FakeRunner,
    FakeWait,
    make_context,
)

RUN = "run-1"
OTHER_RUN = "run-2"


class TickClock(FakeClock):
    """A fake clock that keeps tenths exact, so a poll boundary is not a float accident."""

    def advance(self, seconds):
        self.value = round(self.value + seconds, 6)
        return self.value


def read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def write_json(path, document):
    directory = os.path.dirname(path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(document, handle)


class FakeMember:
    """A process in a group that is not its leader: its lifetime does not end the group."""

    def __init__(self, ignore=()):
        self.ignore = set(ignore)
        self.alive = True
        self.signals = []

    def signal(self, sig):
        self.signals.append(sig)
        if not self.alive or sig in self.ignore:
            return
        self.alive = False


class FakeProcess:
    """One fake process-group leader the runner can poll, signal and reap.

    `auto_exit` (the default) makes it finish by itself on the first poll, like a command that
    succeeds; `auto_exit=False` keeps it alive until a signal that is not in `ignore` arrives.
    `members` are the other processes of the group: they keep the group alive after the leader
    exits, and each has its own signals to ignore.

    `zombie` models the reaping rule: with `zombie=True` (the default, a process this runner
    started) a leader that has died but has not been `poll`ed or `wait`ed for is still a member of
    its group, exactly as a real zombie is; `zombie=False` is a group this runner did not start
    (an orphan of a dead run), whose parent reaps it, so a dead leader is gone at once.
    """

    def __init__(self, pid=4242, code=0, output=b"", stderr_output=b"", ignore=(),
                 on_poll=None, auto_exit=True, members=(), zombie=True):
        self.pid = pid
        self.code = code
        self.output = output
        self.stderr_output = stderr_output
        self.ignore = set(ignore)
        self.on_poll = on_poll
        self.auto_exit = auto_exit
        self.members = list(members)
        self.zombie = zombie
        self.running = True
        self.reaped = False
        self.signals = []

    def poll(self):
        if self.on_poll is not None:
            self.on_poll()
        if self.running and self.auto_exit:
            self.running = False
        if self.running:
            return None
        self.reaped = True  # a poll that sees the exit reaps it, as Popen.poll does
        return self.code

    def wait(self):
        self.reaped = True
        self.running = False
        return self.code

    def group_alive(self):
        """The leader or any member still exists: what `killpg(pgid, 0)` would say."""
        if self.running:
            return True
        if self.zombie and not self.reaped:
            return True
        return any(member.alive for member in self.members)

    def signal(self, sig):
        self.signals.append(sig)
        for member in self.members:
            member.signal(sig)
        if not self.running or sig in self.ignore:
            return
        self.running = False
        self.code = -int(sig)


class FakeProcesses:
    """The injected process API: scripted groups, recorded spawns, signals and clock ticks."""

    def __init__(self, spawn=None, known=None, missing=(), clock=None, wait=None):
        self.pending = list(spawn or [])
        self.by_pid = dict((process.pid, process) for process in list(known or []) + self.pending)
        self.missing = set(missing)
        self.clock = clock
        self.wait = wait
        self.spawns = []
        self.signals = []
        self.at = []
        self.alive_checks = []
        self.on_signal = None

    @staticmethod
    def _emit(handle, data):
        if handle is None or data is None or isinstance(handle, int):
            return
        handle.write(data)
        handle.flush()

    def spawn(self, argv, cwd, env, stdout, stderr):
        self.spawns.append({"argv": list(argv), "cwd": cwd, "env": dict(env)})
        if argv and argv[0] in self.missing:
            raise FileNotFoundError(argv[0])
        process = self.pending.pop(0) if self.pending else FakeProcess()
        self.by_pid[process.pid] = process
        self._emit(stdout, process.output)
        if stderr is not subprocess.STDOUT:
            self._emit(stderr, process.stderr_output)
        return process

    def _tick(self):
        return self.clock.now() if self.clock is not None else 0.0

    def signal_group(self, pgid, sig):
        self.signals.append((pgid, sig))
        self.at.append(self._tick())
        process = self.by_pid.get(pgid)
        if process is not None:
            process.signal(sig)
        if self.on_signal is not None:
            self.on_signal(pgid, sig)

    def group_alive(self, pgid):
        self.alive_checks.append(pgid)
        process = self.by_pid.get(pgid)
        return bool(process is not None and process.group_alive())


class RunFixture(unittest.TestCase):
    """A temporary checkout with the `build/verify/` layout of design D10."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.repo = os.path.realpath(self._tmp.name)
        self.verify_dir = os.path.join(self.repo, "build", "verify")
        self.runs_dir = os.path.join(self.verify_dir, "runs")
        self.run_dir = os.path.join(self.runs_dir, RUN)
        self.running_path = os.path.join(self.verify_dir, "running.json")
        self.last_run_path = os.path.join(self.verify_dir, "last-run.json")
        self.clock = TickClock(0.0)
        self.wait = FakeWait(self.clock)
        self.lines = []

    def context(self, processes=None, deadline=None, run_dir=None, git=None, files=None,
                runner=None):
        runner = runner or Runner(self.clock, self.wait,
                                  processes or FakeProcesses(clock=self.clock,
                                                             wait=self.wait))
        return make_context(
            repo=self.repo,
            common_dir=os.path.join(self.repo, ".git"),
            git=git or FakeGit(),
            runner=runner,
            clock=self.clock,
            wait=self.wait,
            fs=FakeFs(files=files),
            run_dir=run_dir or self.run_dir,
            deadline=deadline,
            log=self.lines.append,
        )

    def log_path(self, step="web-extension.lint", number=1):
        return os.path.join(self.run_dir, "%s.%d.log" % (step, number))

    def runner(self, processes):
        return Runner(self.clock, self.wait, processes)


class TailTest(RunFixture):
    def test_tail_60_lines_300_chars(self):
        # D9: the last 60 lines of the log, each cut at 300 characters.
        output = b"".join(("%04d-" % number).encode("utf-8") + b"x" * 395 + b"\n"
                          for number in range(1, 501))
        processes = FakeProcesses(spawn=[FakeProcess(pid=700, output=output)],
                                  clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["/bin/true"], self.repo, {"PATH": ""},
                                             self.log_path(), 100.0, False)
        self.assertEqual(outcome.kind, "ok")
        self.assertEqual(len(outcome.tail), 60)
        for line in outcome.tail:
            self.assertEqual(len(line), 300)
        self.assertTrue(outcome.tail[0].startswith("0441-"))
        self.assertTrue(outcome.tail[-1].startswith("0500-"))
        self.assertEqual(outcome.log, self.log_path())


class CutoffTest(RunFixture):
    def test_cutoff_45s_before_deadline(self):
        # D9: min(step limit, deadline - 45 s); no deadline means the step's own limit.
        context = make_context(clock=TickClock(100.0), wait=self.wait, deadline=1000.0)
        self.assertEqual(step_cutoff(context, 600), 700.0)
        self.assertEqual(step_cutoff(context, 1000), 955.0)
        self.assertEqual(step_cutoff(context, 10), 110.0)
        context.deadline = None
        self.assertEqual(step_cutoff(context, 1000), 1100.0)
        context.deadline = 1000.0
        context.clock.value = 956.0
        self.assertTrue(verify._past_cutoff(context))


class TerminateTest(RunFixture):
    def test_term_grace_kill_sequence(self):
        # D9: SIGTERM, a 10-second grace, SIGKILL, reap; the fake ignores SIGTERM on purpose.
        process = FakeProcess(pid=800, ignore={signal.SIGTERM}, auto_exit=False)
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["slow"], self.repo, {"PATH": ""},
                                             self.log_path(), 5.0, False)
        self.assertEqual(outcome.kind, "timeout")
        self.assertEqual(process.signals, [signal.SIGTERM, signal.SIGKILL])
        self.assertEqual(processes.signals, [(800, signal.SIGTERM), (800, signal.SIGKILL)])
        # The signals were ten seconds apart: the grace, not a second poll at the cutoff.
        self.assertEqual(processes.at, [5.0, 15.0])
        self.assertTrue(process.reaped)
        self.assertEqual(outcome.code, -int(signal.SIGKILL))

    def test_leader_that_honours_term_ends_promptly(self):
        # A leader that dies on SIGTERM must be reaped before the group is judged alive: its
        # zombie would otherwise keep the grace running for ten seconds and earn a SIGKILL.
        process = FakeProcess(pid=809, auto_exit=False)
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["sleep", "30"], self.repo, {"PATH": ""},
                                             self.log_path(), 1.0, False)
        self.assertEqual(outcome.kind, "timeout")
        self.assertEqual(outcome.code, -int(signal.SIGTERM))
        self.assertEqual(processes.signals, [(809, signal.SIGTERM)])
        self.assertEqual(processes.at, [1.0])
        self.assertEqual(outcome.elapsed_s, 1.0)  # the cutoff, not cutoff + the grace
        self.assertTrue(process.reaped)
        self.assertIsNone(read_json(self.running_path))


class GroupModelTest(unittest.TestCase):
    def test_fake_distinguishes_running_zombie_and_empty(self):
        # The model the runner tests rely on: a dead but unreaped leader is still a group member.
        member = FakeMember(ignore={signal.SIGTERM})
        process = FakeProcess(pid=1, auto_exit=False, members=[member])
        self.assertTrue(process.group_alive())          # (a) a running leader
        process.signal(signal.SIGTERM)
        self.assertFalse(process.running)
        self.assertTrue(process.group_alive())          # (b) a zombie, plus a live member
        self.assertEqual(process.poll(), -int(signal.SIGTERM))
        self.assertTrue(process.group_alive())          # the member still keeps the group alive
        member.signal(signal.SIGKILL)
        self.assertFalse(process.group_alive())         # (c) an empty group
        orphan = FakeProcess(pid=2, zombie=False)
        orphan.signal(signal.SIGTERM)
        self.assertFalse(orphan.group_alive())          # a group we did not start: its parent reaps


class GroupLifetimeTest(RunFixture):
    def test_leader_exit_keeps_the_group_until_the_kill(self):
        # Important 1: the grace and the SIGKILL belong to the whole group. A leader that exits
        # on SIGTERM must not end the grace while a member ignores it, and the running.json entry
        # stays until the group is confirmed gone.
        member = FakeMember(ignore={signal.SIGTERM})
        process = FakeProcess(pid=810, auto_exit=False, members=[member])
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        seen = []
        processes.on_signal = lambda pgid, sig: seen.append((sig, read_json(self.running_path)))
        outcome = self.runner(processes).run(["slow"], self.repo, {"PATH": ""},
                                             self.log_path(), 1.0, False)
        self.assertEqual(outcome.kind, "timeout")
        self.assertEqual(outcome.code, -int(signal.SIGTERM))  # the leader itself died on TERM
        self.assertEqual(processes.signals, [(810, signal.SIGTERM), (810, signal.SIGKILL)])
        self.assertEqual(processes.at, [1.0, 11.0])
        self.assertFalse(member.alive)
        self.assertEqual(member.signals, [signal.SIGTERM, signal.SIGKILL])
        self.assertTrue(process.reaped)
        self.assertEqual([entry[1]["groups"] for entry in seen],
                         [[{"run": RUN, "pgid": 810}], [{"run": RUN, "pgid": 810}]])
        self.assertIsNone(read_json(self.running_path))

    def test_surviving_member_keeps_the_running_entry(self):
        # D9: an entry is forgotten only once the group is confirmed gone; a member that survives
        # the SIGKILL keeps the record so the next lock holder can clean it up.
        member = FakeMember(ignore={signal.SIGTERM, signal.SIGKILL})
        process = FakeProcess(pid=811, auto_exit=False, members=[member])
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["slow"], self.repo, {"PATH": ""},
                                             self.log_path(), 1.0, False)
        self.assertEqual(outcome.kind, "timeout")
        self.assertEqual(processes.signals, [(811, signal.SIGTERM), (811, signal.SIGKILL)])
        self.assertTrue(member.alive)
        self.assertEqual(read_json(self.running_path)["groups"],
                         [{"run": RUN, "pgid": 811}])

    def test_normal_exit_with_a_live_member_keeps_the_entry(self):
        # The same rule after a normal exit: the leader is reaped but the group is not gone.
        member = FakeMember()
        process = FakeProcess(pid=812, members=[member])
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["/bin/true"], self.repo, {"PATH": ""},
                                             self.log_path(), 100.0, False)
        self.assertEqual(outcome.kind, "ok")
        self.assertEqual(outcome.code, 0)
        self.assertTrue(member.alive)
        self.assertEqual(read_json(self.running_path)["groups"],
                         [{"run": RUN, "pgid": 812}])


class SpawnTest(RunFixture):
    def test_capture_separates_stdout_and_stderr(self):
        # The Task-6 contract: with capture=True both streams come back separately and in the log.
        process = FakeProcess(pid=778, output=b"1.2.3\n",
                              stderr_output=b'openjdk version "21.0.12"\n')
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["java", "-version"], self.repo, {"PATH": ""},
                                             self.log_path("java"), 100.0, True)
        self.assertEqual(outcome.kind, "ok")
        self.assertEqual(outcome.stdout, ["1.2.3"])
        self.assertEqual(outcome.stderr, ['openjdk version "21.0.12"'])
        with open(self.log_path("java"), "r", encoding="utf-8") as handle:
            text = handle.read()
        self.assertIn("1.2.3", text)
        self.assertIn('openjdk version "21.0.12"', text)
        self.assertLess(text.index("1.2.3"), text.index("openjdk"))

    def test_spawn_failure_is_not_run(self):
        processes = FakeProcesses(missing={"/nope"}, clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["/nope", "arg"], self.repo, {"PATH": ""},
                                             self.log_path("nope"), 100.0, False)
        self.assertEqual(outcome.kind, "not_run")
        self.assertIn("/nope", outcome.error)
        self.assertIsNone(read_json(self.running_path))


class RunningJsonTest(RunFixture):
    def test_running_json_recorded_and_cleared(self):
        # D9: the group is in running.json under the run id while it runs, gone once reaped.
        seen = []
        process = FakeProcess(pid=777, on_poll=lambda: seen.append(read_json(self.running_path)))
        processes = FakeProcesses(spawn=[process], clock=self.clock, wait=self.wait)
        outcome = self.runner(processes).run(["/bin/true"], self.repo, {"PATH": ""},
                                             self.log_path(), 100.0, False)
        self.assertEqual(outcome.kind, "ok")
        self.assertEqual(seen[0], {"version": 1, "groups": [{"run": RUN, "pgid": 777}]})
        self.assertIsNone(read_json(self.running_path))


class LockTest(RunFixture):
    def test_lock_tried_once(self):
        # D9: the run lock is a non-blocking flock tried exactly once; a held lock is contention.
        path = os.path.join(self.verify_dir, "lock")
        first = RunLock(path)
        self.assertTrue(first.try_acquire())
        self.assertIsNotNone(first.fd)
        second = RunLock(path)
        self.assertFalse(second.try_acquire())
        self.assertIsNone(second.fd)
        first.release()
        self.assertIsNone(first.fd)
        self.assertTrue(second.try_acquire())
        second.release()
        with mock.patch.object(verify, "_lock_fd", side_effect=OSError("busy")) as attempt:
            self.assertFalse(RunLock(path).try_acquire())
        self.assertEqual(attempt.call_count, 1)


class OrphanTest(RunFixture):
    def record(self, *groups):
        write_json(self.running_path, {"version": 1, "groups": [
            {"run": run, "pgid": pgid} for run, pgid in groups]})

    def test_orphans_killed_and_confirmed(self):
        # D9: a group recorded under another run id gets SIGTERM, then SIGKILL after the grace,
        # and is confirmed gone with killpg(pgid, 0) before the entries are cleared.
        orphan = FakeProcess(pid=5001, ignore={signal.SIGTERM}, auto_exit=False, zombie=False)
        own = FakeProcess(pid=5002, auto_exit=False, zombie=False)
        self.record((OTHER_RUN, 5001), (RUN, 5002))
        processes = FakeProcesses(known=[orphan, own], clock=self.clock, wait=self.wait)
        context = self.context(processes=processes)
        self.assertTrue(cleanup_orphans(context, RUN))
        self.assertEqual(processes.signals,
                         [(5001, signal.SIGTERM), (5001, signal.SIGKILL)])
        self.assertEqual(processes.at, [0.0, 10.0])
        self.assertIn(5001, processes.alive_checks)
        self.assertEqual(own.signals, [])
        self.assertEqual(read_json(self.running_path)["groups"],
                         [{"run": RUN, "pgid": 5002}])

    def test_orphan_alive_after_15s_is_contention(self):
        # D9: a group still alive after 15 seconds makes this run contention; entries stay.
        orphan = FakeProcess(pid=5003, ignore={signal.SIGTERM, signal.SIGKILL},
                             auto_exit=False, zombie=False)
        self.record((OTHER_RUN, 5003))
        processes = FakeProcesses(known=[orphan], clock=self.clock, wait=self.wait)
        context = self.context(processes=processes)
        self.assertFalse(cleanup_orphans(context, RUN))
        self.assertEqual(self.clock.now(), 15.0)
        self.assertEqual(processes.signals,
                         [(5003, signal.SIGTERM), (5003, signal.SIGKILL)])
        self.assertEqual(read_json(self.running_path)["groups"],
                         [{"run": OTHER_RUN, "pgid": 5003}])


def failure(step_id, outcome, rerun):
    return (step_id, outcome, rerun)


class ReportTest(RunFixture):
    def test_failure_summary(self):
        # D10/spec "Failure summary": the last 60 lines, the exact re-run command, the log, exit 1.
        log = self.log_path()
        tail = ["npm error line %d" % number for number in range(1, 501)]
        results = {"web-extension": NodeResult("FAIL", None, [], [
            failure("web-extension.lint",
                    Outcome("fail", code=1, tail=tail, log=log),
                    "cd web-extension && npm run lint")])}
        text = render(results, [])
        self.assertIn("web-extension: FAIL", text)
        self.assertIn("web-extension.lint: FAIL (exit 1)", text)
        self.assertIn("cd web-extension && npm run lint", text)
        self.assertIn(log, text)
        self.assertIn("npm error line 500", text)
        self.assertIn("npm error line 441", text)
        self.assertNotIn("npm error line 440", text)
        self.assertEqual(exit_code(results, []), 1)

    def test_failure_summary_trims_a_long_tail(self):
        # Important 2: one failure with 60 × 300-character lines must keep the step, the re-run
        # command, the log path and the newest tail line inside the 8 KiB cap.
        tail = [("%03d " % number) + "y" * 296 for number in range(1, 61)]
        log = self.log_path()
        results = {"web-extension": NodeResult("FAIL", None, [], [
            failure("web-extension.lint",
                    Outcome("fail", code=1, tail=tail, log=log),
                    "cd web-extension && npm run lint")])}
        text = render(results, [])
        self.assertLessEqual(len(text.encode("utf-8")), 8192)
        self.assertIn("web-extension.lint: FAIL (exit 1)", text)
        self.assertIn("cd web-extension && npm run lint", text)
        self.assertIn(log, text)
        self.assertIn(tail[-1], text)
        self.assertNotIn(tail[0], text)
        self.assertTrue(any("build/verify/last-run.json" in line
                            for line in text.splitlines()))
        self.assertEqual(exit_code(results, []), 1)

    def test_summary_overflow_keeps_status_lines(self):
        # D10/spec "Summary overflow": at most 8 KiB, every status line, and the pointer.
        nodes = ["android", "web-extension", "rust"]
        results = {}
        for node in nodes:
            tail = [("%s-%03d " % (node, number)) + "x" * 280 for number in range(1, 61)]
            results[node] = NodeResult("FAIL", None, [], [
                failure("%s.lint" % node,
                        Outcome("fail", code=1, tail=tail, log=self.log_path("%s.lint" % node)),
                        "cd %s && ./gradlew lint" % node)])
        text = render(results, [])
        self.assertLessEqual(len(text.encode("utf-8")), 8192)
        for node in nodes:
            self.assertIn("%s: FAIL" % node, text)
        self.assertTrue(any("build/verify/last-run.json" in line
                            for line in text.splitlines()))
        self.assertEqual(exit_code(results, []), 1)

    def test_summary_overflow_from_notes_keeps_status_lines_and_pointer(self):
        # Phase A: the "tests: none related" note lists every changed path, and on a wide branch
        # the notes alone pass 8 KiB. Every node keeps its status line, the missing-tool fix still
        # prints, and the summary stays at most 8 KiB and points at last-run.json.
        note = "tests: none related (%s)" % " ".join(
            "some/deep/path/file_%03d.py" % number for number in range(1, 151))
        fix = "run `./gradlew installCargoDeny` and put its bin directory on PATH"
        outcome = Outcome("not_run", fix=fix, log=self.log_path("supply-chain.supply-chain"),
                          error="path-tool: cargo-deny is required (any version)\nfix: " + fix)
        results = {
            "android": NodeResult("PASS", None, [note], []),
            "web-extension": NodeResult("PASS", None, [note], []),
            "supply-chain": NodeResult("NOT RUN", "cargo-deny is required", [], [
                failure("supply-chain.supply-chain", outcome,
                        "cd . && verify/verify-supply-chain.sh")]),
        }
        text = render(results, [])
        self.assertLessEqual(len(text.encode("utf-8")), 8192)
        lines = text.splitlines()
        for node in ("android", "web-extension", "supply-chain"):
            self.assertTrue(any(line.startswith("%s:" % node) for line in lines), node)
        self.assertIn(fix, text)
        self.assertTrue(any("build/verify/last-run.json" in line for line in lines))
        self.assertEqual(exit_code(results, []), 2)

    def test_failure_details_win_the_budget_over_notes(self):
        # Important 1: many small notes can fill the cap on their own. Failure details are what the
        # spec requires, so the fix and the re-run command survive and the notes are dropped.
        notes = ["tests: none related (path/%04d/source.py)" % number
                 for number in range(1, 401)]
        fix = "run `./gradlew installCargoDeny` and put its bin directory on PATH"
        results = {
            "android": NodeResult("PASS", None, notes, []),
            "supply-chain": NodeResult("NOT RUN", "cargo-deny is required", [], [
                failure("supply-chain.supply-chain",
                        Outcome("not_run", fix=fix,
                                log=self.log_path("supply-chain.supply-chain"),
                                error="path-tool: cargo-deny is required (any version)\nfix: " + fix),
                        "cd . && verify/verify-supply-chain.sh")]),
            "web-extension": NodeResult("FAIL", None, [], [
                failure("web-extension.lint",
                        Outcome("fail", code=1, tail=["npm error lint"],
                                log=self.log_path("web-extension.lint")),
                        "cd web-extension && npm run lint")]),
        }
        text = render(results, [])
        self.assertLessEqual(len(text.encode("utf-8")), 8192)
        lines = text.splitlines()
        for node in ("android", "supply-chain", "web-extension"):
            self.assertTrue(any(line.startswith("%s:" % node) for line in lines), node)
        self.assertIn(fix, text)
        self.assertIn("cd web-extension && npm run lint", text)
        self.assertTrue(any("build/verify/last-run.json" in line for line in lines))
        self.assertNotIn(notes[-1], text)
        self.assertEqual(exit_code(results, []), 1)

    def test_missing_tool_exit_2(self):
        # D10: an unexpected NOT RUN is exit 2, and its fix is in the summary.
        fix = "install a JDK 21 and run config set java_home"
        outcome = Outcome("not_run", fix=fix, log=self.log_path("android.lint"),
                          error="java-home: .java-version pins 21 (major 21)\nfix: " + fix)
        results = {
            "android": NodeResult("NOT RUN", "no JDK 21", [],
                                  [failure("android.lint", outcome,
                                           "cd android && ./gradlew lintDebug")]),
            "tooling": NodeResult("PASS"),
        }
        text = render(results, [])
        self.assertIn("android: NOT RUN (no JDK 21)", text)
        self.assertIn("android.lint: NOT RUN", text)
        self.assertIn(fix, text)
        self.assertIn(".java-version", text)
        self.assertEqual(exit_code(results, []), 2)

    def test_nothing_planned_not_pass(self):
        reason = "nothing planned: no check and no related test for the changed files"
        results = {"protocol": NodeResult("NOT RUN", reason)}
        text = render(results, [])
        self.assertEqual(text.strip(), "protocol: NOT RUN (%s)" % reason)
        self.assertEqual(exit_code(results, []), 0)

    def test_fail_precedence_over_not_run(self):
        planned = NodeResult("NOT RUN", "nothing planned: no check")
        failed = NodeResult("FAIL", None, [], [failure(
            "web-extension.lint", Outcome("fail", code=1),
            "cd web-extension && npm run lint")])
        self.assertEqual(exit_code({"protocol": planned, "web-extension": failed}, []), 1)
        self.assertEqual(exit_code({"protocol": planned, "web-extension": failed},
                                   ["the base cannot be resolved"]), 1)
        self.assertEqual(exit_code({"protocol": planned}, ["the base cannot be resolved"]), 2)
        timed_out = NodeResult("NOT RUN", "cut off", [], [failure(
            "protocol.python", Outcome("timeout"), "cd protocol && npm test")])
        self.assertEqual(exit_code({"protocol": timed_out}, []), 1)

    def test_runs_pruned_to_10(self):
        # D10: the newest 10 run directories are kept.
        for index in range(12):
            os.makedirs(os.path.join(self.runs_dir, "run-%02d" % index))
        context = self.context(run_dir=os.path.join(self.runs_dir, "run-11"))
        write_last_run(context, {"tooling": NodeResult("PASS")}, [])
        kept = sorted(name for name in os.listdir(self.runs_dir)
                      if os.path.isdir(os.path.join(self.runs_dir, name)))
        self.assertEqual(kept, ["run-%02d" % index for index in range(2, 12)])
        self.assertTrue(os.path.isfile(self.last_run_path))

    def test_last_run_json_shape(self):
        # D10: version 1, the node statuses and one step record with its own elapsed_s.
        context = self.context()
        step = {"id": "web-extension.lint", "status": "fail", "elapsed_s": 1.25,
                "rerun": "cd web-extension && npm run lint", "log": self.log_path()}
        results = {"web-extension": NodeResult("FAIL", None,
                                               ["tests: none related (web-extension/x.js)"], [])}
        write_last_run(context, results, [step])
        document = read_json(self.last_run_path)
        self.assertEqual(document["version"], 1)
        self.assertEqual(document["run"], RUN)
        self.assertEqual(document["nodes"]["web-extension"]["status"], "FAIL")
        self.assertEqual(document["nodes"]["web-extension"]["notes"],
                         ["tests: none related (web-extension/x.js)"])
        self.assertEqual(document["steps"], [step])
        self.assertIsInstance(document["steps"][0]["elapsed_s"], float)

    def test_prune_runs_keeps_ten(self):
        for index in range(11):
            os.makedirs(os.path.join(self.runs_dir, "run-%02d" % index))
        context = self.context(run_dir=os.path.join(self.runs_dir, "run-10"))
        self.assertEqual(prune_runs(context), ["run-00"])
        self.assertEqual(len(os.listdir(self.runs_dir)), 10)


EXT = "web-extension/src/background.ts"
BASE = "a" * 40


def fixture_cmap():
    return {"since": "0" * 40,
            "nodes": {"web-extension": {"paths": ["web-extension/"], "release": False}},
            "global": [], "ci-global": [], "unowned": []}


def fixture_table():
    """One node with two steps, so a run can leave its second step not reached."""
    command = {"kind": "check", "cwd": "web-extension", "reuse": False}
    return {
        "version": 1,
        "requirements": {},
        "producers": [],
        "nodes": {"web-extension": {"commands": [
            dict(command, id="web-extension.lint", run=["npm", "run", "lint"]),
            dict(command, id="web-extension.typecheck", run=["npm", "run", "typecheck"]),
        ]}},
    }


class ScriptedRunner(FakeRunner):
    """A fake runner whose `on_call(argv)` may move the injected clock and replace the outcome."""

    def __init__(self, script=None, on_call=None):
        super().__init__(script)
        self.on_call = on_call

    def run(self, argv, cwd, env, log_path, cutoff, capture):
        outcome = super().run(argv, cwd, env, log_path, cutoff, capture)
        replacement = self.on_call(tuple(argv)) if self.on_call is not None else None
        return outcome if replacement is None else replacement


class GateRunTest(RunFixture):
    """The task gate as the verify gate runs it: `run_gate(..., use_passes=True)` under a deadline."""

    def write_nodes(self, nodes, requirements=None):
        """`{node: [command, ...]}` in table order; each node owns the folder of its name."""
        self.cmap = {
            "since": "0" * 40,
            "nodes": dict((node, {"paths": [node + "/"], "release": False}) for node in nodes),
            "global": [], "ci-global": [], "unowned": [],
        }
        document = {"version": 1, "requirements": requirements or {}, "producers": [],
                    "nodes": dict((node, {"commands": commands})
                                  for node, commands in nodes.items())}
        path = os.path.join(self.repo, "scripts", "verify-commands.json")
        write_json(path, document)
        self.table = load_table(path, self.cmap)
        self.changed = ["%s/file.txt" % node for node in nodes]

    def command(self, step_id, *run, **extra):
        return dict({"id": step_id, "kind": "check", "cwd": ".", "reuse": False,
                     "run": list(run)}, **extra)

    def run_gate(self, runner=None, deadline=10000.0):
        context = self.context(
            git=FakeGit(diff=self.changed, base=BASE), runner=runner or FakeRunner(),
            deadline=deadline,
            files=dict((os.path.join(self.repo, path), b"") for path in self.changed))
        return run_gate("task", None, context, self.table, self.cmap, use_passes=True)

    def crossing(self, deadline, slow, outcome=None):
        """A runner whose `slow` command ends inside the reserve before the deadline."""
        def on_call(argv):
            if argv == (slow,):
                self.clock.value = deadline - 45.0 + 1.0
                return outcome
            return None
        return ScriptedRunner(on_call=on_call)

    def statuses(self, outcome):
        recorded = dict((step["id"], step["status"])
                        for step in read_json(self.last_run_path)["steps"])
        self.assertEqual(recorded, dict((step["id"], step["status"]) for step in outcome.steps))
        return recorded

    def test_command_over_the_budget_is_cut_off_and_named(self):
        self.write_nodes({"web-extension": [
            self.command("web-extension.first", "first"),
            self.command("web-extension.slow", "slow"),
            self.command("web-extension.after", "after"),
        ]})
        outcome = self.run_gate(deadline=1000.0, runner=self.crossing(
            1000.0, "slow", Outcome("timeout", tail=["still running"])))
        self.assertEqual(exit_code(outcome.results, outcome.errors), 1)
        text = render(outcome.results, outcome.errors)
        self.assertIn("web-extension.slow: TIMEOUT", text)
        self.assertIn("still running", text)
        self.assertEqual(self.statuses(outcome), {
            "web-extension.first": "ok", "web-extension.slow": "timeout",
            "web-extension.after": "not_reached"})
        self.assertEqual(
            verify._step_progress(outcome.steps),
            "steps: web-extension.first OK; web-extension.slow TIMEOUT; "
            "web-extension.after not reached")

    def test_deadline_between_two_steps_is_incomplete(self):
        self.write_nodes({"web-extension": [
            self.command("web-extension.first", "first"),
            self.command("web-extension.after", "after"),
        ]})
        outcome = self.run_gate(deadline=100.0, runner=self.crossing(100.0, "first"))
        self.assertTrue(outcome.incomplete)
        self.assertEqual(outcome.problems, [])
        self.assertEqual(self.statuses(outcome), {
            "web-extension.first": "ok", "web-extension.after": "not_reached"})

    def test_deadline_before_a_node_starts_no_probe(self):
        # The first node's step ends inside the reserve. The lookup of the next node must not probe,
        # because a probe that cannot finish would be reported as a timeout nobody can fix.
        self.write_nodes({
            "aaa": [self.command("aaa.slow", "slow")],
            "web-extension": [self.command("web-extension.lint", "lint", requires=["node"])],
        }, requirements={"node": {"kind": "path", "path": "node-tree", "fix": "install Node"}})
        looked_up = []
        original = verify.remembered

        def recording(*args, **kwargs):
            looked_up.append(args[0])
            return original(*args, **kwargs)

        runner = self.crossing(1000.0, "slow")
        with mock.patch.object(verify, "remembered", recording):
            outcome = self.run_gate(deadline=1000.0, runner=runner)
        self.assertEqual(looked_up, ["aaa"])
        self.assertTrue(outcome.incomplete)
        self.assertEqual(outcome.problems, [])
        self.assertEqual([call["argv"] for call in runner.calls], [["slow"]])
        self.assertEqual(self.statuses(outcome), {
            "aaa.slow": "ok", "web-extension.lint": "not_reached"})

    def test_deadline_across_every_node_is_incomplete(self):
        self.write_nodes({
            "aaa": [self.command("aaa.slow", "slow")],
            "bbb": [self.command("bbb.check", "bbb", requires=["node"])],
            "web-extension": [self.command("web-extension.check", "extension", requires=["node"])],
        }, requirements={"node": {"kind": "path", "path": "node-tree", "fix": "install Node"}})
        runner = self.crossing(1000.0, "slow")
        outcome = self.run_gate(deadline=1000.0, runner=runner)
        self.assertTrue(outcome.incomplete)
        self.assertEqual(outcome.problems, [])
        self.assertEqual([call["argv"] for call in runner.calls], [["slow"]])
        self.assertEqual(self.statuses(outcome), {
            "aaa.slow": "ok", "bbb.check": "not_reached", "web-extension.check": "not_reached"})

    def test_failure_wins_over_an_incomplete_run(self):
        self.write_nodes({"web-extension": [
            self.command("web-extension.first", "first"),
            self.command("web-extension.slow", "slow"),
            self.command("web-extension.after", "after"),
        ]})
        outcome = self.run_gate(deadline=100.0, runner=self.crossing(
            100.0, "slow", Outcome("fail", code=1, tail=["boom"])))
        self.assertEqual(exit_code(outcome.results, outcome.errors), 1)
        self.assertEqual(outcome.problems, [("web-extension", "web-extension.slow", "fail")])
        self.assertIn("web-extension.slow: FAIL (exit 1)", render(outcome.results, outcome.errors))
        self.assertEqual(self.statuses(outcome)["web-extension.after"], "not_reached")

    def test_orphans_are_cleaned_before_planning(self):
        self.write_nodes({"web-extension": [self.command("web-extension.lint", "lint")]})
        write_json(self.running_path,
                   {"version": 1, "groups": [{"run": "dead-run", "pgid": 5003}]})
        orphan = FakeProcess(pid=5003, auto_exit=False, zombie=False)
        processes = FakeProcesses(known=[orphan], spawn=[FakeProcess(pid=700)],
                                  clock=self.clock, wait=self.wait)
        planned_after = []
        original = verify.plan

        def recording(*args, **kwargs):
            planned_after.extend(processes.signals)
            return original(*args, **kwargs)

        with mock.patch.object(verify, "plan", recording):
            outcome = self.run_gate(runner=self.runner(processes))
        self.assertEqual(planned_after, [(5003, signal.SIGTERM)])
        self.assertIn(5003, processes.alive_checks)
        self.assertEqual(outcome.results["web-extension"].status, "PASS")

    def test_concurrent_run_is_contention_and_records_no_pass(self):
        self.write_nodes({"web-extension": [self.command("web-extension.lint", "lint")]})
        holder = RunLock(os.path.join(self.verify_dir, "lock"))
        self.assertTrue(holder.try_acquire())
        self.addCleanup(holder.release)
        runner = FakeRunner()
        outcome = self.run_gate(runner=runner)
        self.assertTrue(outcome.contended)
        self.assertEqual(outcome.errors, [verify.CONTENTION])
        self.assertEqual(runner.calls, [])
        self.assertIsNone(read_json(os.path.join(self.verify_dir, "passes.json")))
        self.assertIsNone(read_json(self.last_run_path))

    def test_mixed_run_lists_the_remembered_node(self):
        self.write_nodes({
            "android": [self.command("android.lint", "lint")],
            "web-extension": [self.command("web-extension.lint", "extension")],
        })
        runner = FakeRunner(script={("lint",): Outcome("fail", code=1)})
        with mock.patch.object(verify, "remembered",
                               lambda node, *_rest: (node == "web-extension", None)):
            outcome = self.run_gate(runner=runner)
        text = render(outcome.results, outcome.errors)
        self.assertIn("web-extension: PASS (remembered)", text)
        self.assertIn("android.lint: FAIL (exit 1)", text)
        self.assertEqual([call["argv"] for call in runner.calls], [["lint"]])

    def test_missing_tool_names_its_fix(self):
        self.write_nodes(
            {"web-extension": [self.command("web-extension.lint", "lint",
                                            requires=["web-extension.node_modules"])]},
            requirements={"web-extension.node_modules": {
                "kind": "path", "path": "web-extension/node_modules",
                "fix": "run `npm ci` in web-extension"}})
        outcome = self.run_gate()
        self.assertEqual(exit_code(outcome.results, outcome.errors), 2)
        self.assertIn("run `npm ci` in web-extension", render(outcome.results, outcome.errors))


class BranchOnlyNoteTest(RunFixture):
    def test_a_branch_only_note_still_exits_0(self):
        # A test with no `related` strategy is a branch-only note in the task gate, not a failure.
        table = fixture_table()
        table["nodes"]["web-extension"]["commands"].append({
            "kind": "test", "id": "web-extension.integration", "cwd": "web-extension",
            "reuse": False, "run": ["npm", "run", "integration"]})
        table_path = os.path.join(self.repo, "scripts", "verify-commands.json")
        write_json(table_path, table)
        cmap = fixture_cmap()
        context = self.context(git=FakeGit(diff=[EXT], base=BASE), runner=FakeRunner())
        outcome = run_gate("task", None, context, load_table(table_path, cmap), cmap)
        self.assertEqual(exit_code(outcome.results, outcome.errors), 0)
        self.assertIn(verify.BRANCH_ONLY_NOTE % "web-extension.integration",
                      outcome.results["web-extension"].notes)


if __name__ == "__main__":
    unittest.main()

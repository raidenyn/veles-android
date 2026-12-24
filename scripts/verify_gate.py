#!/usr/bin/env python3
"""The two commands of the agent harness verify gate (`verify-gate.gates` in `.agents/harness.json`).

Without an argument it is the `turn-end` command: the task gate of `scripts/verify.py` in this process,
with the remembered passes, so a node whose inputs are unchanged since it passed is `PASS (remembered)`.

With `--push` it is the `task-end` command, whose pass opens the push gate: a checkout with uncommitted
or untracked files is refused, because the gate accepts a later commit with the same content while some
checks read only tracked files; otherwise it is the same task gate, remembered passes included. A pass
recorded while a file was untracked does not match once that file is committed.

Both run under a deadline that stops them cleanly before the gate's limit, and both wait for a run that
holds `build/verify/lock`, for at most half of their budget, instead of failing.

Stdlib only; Python 3.8 compatible. See docs/verify.md, "The verify gate".
"""
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(REPO, "scripts")
HARNESS_JSON = os.path.join(REPO, ".agents", "harness.json")
# A budget is the level's `timeoutSeconds` less this margin, so a run ends before the gate kills the
# command. At most half of the budget goes to waiting for a held lock; the rest is the run's.
WAIT_MARGIN_SECONDS = 60
LEVEL_TIMEOUT_SECONDS = {"turn-end": 1740, "task-end": 3600}  # when the settings cannot be read
DIRTY = "verify: the push check needs a clean checkout; commit or remove the changes, then run it again"
UNREADABLE = "verify: the push check cannot read `git status`: %s"
USAGE = "usage: verify_gate.py [--push]"
POLL_SECONDS = 2


def checkout_refusal(repo):
    """Why the push check refuses this checkout, or None when it is clean, untracked files included."""
    try:
        result = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"],
            cwd=repo, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    except OSError as error:
        return UNREADABLE % error
    if result.returncode != 0:
        return UNREADABLE % result.stderr.decode("utf-8", "replace").strip()
    return DIRTY if result.stdout.strip() else None


def level_timeout_seconds(level, path=HARNESS_JSON):
    """`gates.<level>.timeoutSeconds` from `.agents/harness.json`, else the level's default."""
    try:
        with open(path) as handle:
            timeout = json.load(handle)["verify-gate"]["gates"][level]["timeoutSeconds"]
    except (OSError, ValueError, KeyError, TypeError):
        timeout = None
    if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or timeout <= 0:
        return LEVEL_TIMEOUT_SECONDS[level]
    return timeout


def full_run(verify, ctx, budget):
    """The turn-end command: the task gate with remembered passes, on a clean and a dirty tree."""
    return _task_gate(verify, ctx, budget, lambda deadline: (deadline, True))


def push_run(verify, ctx, budget, refusal=checkout_refusal):
    """The push check: the task gate with remembered passes, on a clean checkout only."""

    def attempt(deadline):
        reason = refusal(ctx.repo)
        if reason is not None:
            ctx.log(reason)
            return 2
        return deadline, True

    return _task_gate(verify, ctx, budget, attempt)


def _task_gate(verify, ctx, budget, attempt):
    """Run the task gate within `budget` seconds, waiting for a held run lock.

    `attempt(deadline)` reads the tree before each try and answers `(deadline, use_passes)` for the
    run, or an exit code that ends it. A held run lock is waited for, for at most half of the
    budget; an orphan that cannot be stopped is not waited for.

    Returns the exit code `verify.py` would: 0, 1 for a `FAIL` or timeout, 2 for a selection error,
    an unexpected `NOT RUN`, a contention or a run its deadline cut short.
    """
    try:
        cmap = verify.components.load_map(os.path.join(ctx.repo, ".github", "components.json"))
        table = verify.load_table(os.path.join(ctx.repo, "scripts", "verify-commands.json"), cmap)
    except (verify.TableError, OSError, ValueError) as error:
        ctx.log("verify: %s" % error)
        return 2
    started = ctx.clock.now()
    wait_until = started + budget / 2.0
    while True:
        answer = attempt(started + budget)
        if isinstance(answer, int):
            return answer
        ctx.deadline, use_passes = answer
        result = verify.run_gate("task", None, ctx, table, cmap, use_passes=use_passes)
        held = result.contended and verify.CONTENTION in result.errors
        if not held or ctx.clock.now() >= wait_until:
            break
        ctx.wait.sleep(POLL_SECONDS)
    return _report(verify, ctx, result)


def _report(verify, ctx, result):
    """Print one run's result and return its exit code."""
    if result.contended:
        for error in result.errors:
            ctx.log("verify: %s" % error)
        return 2
    selection = result.selection
    if not result.errors and selection is not None and not selection.files:
        ctx.log("verify: nothing changed against %s" % selection.base)
        return 0
    if not result.errors and selection is not None and selection.only_unowned:
        ctx.log("verify: only unowned paths changed (%s)" % ", ".join(selection.files))
        return 0
    for line in verify.render(result.results, result.errors).splitlines():
        ctx.log(line)
    if result.incomplete or any(step.get("status") == "timeout" for step in result.steps):
        ctx.log(verify._step_progress(result.steps))
    code = verify.exit_code(result.results, result.errors)
    if code == 0 and result.incomplete:
        # `verify.py` counts steps its deadline left unrun as no problem; the gate would record that
        # as a full pass, so it is a failure here.
        ctx.log("verify: the task gate stopped at its deadline before every step ran; run it again")
        code = 2
    return code


def load_verify():
    if SCRIPTS not in sys.path:
        sys.path.insert(0, SCRIPTS)
    import verify  # noqa: E402  (scripts/verify.py)

    return verify


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv not in ([], ["--push"]):
        print(USAGE, file=sys.stderr)
        return 2
    verify = load_verify()
    ctx = verify.real_context()
    turn_end = level_timeout_seconds("turn-end")
    if not argv:
        return full_run(verify, ctx, max(0, turn_end - WAIT_MARGIN_SECONDS))
    # The task-end limit covers both commands, and the turn-end one runs first.
    budget = level_timeout_seconds("task-end") - turn_end - WAIT_MARGIN_SECONDS
    return push_run(verify, ctx, max(0, budget))


if __name__ == "__main__":
    sys.exit(main())

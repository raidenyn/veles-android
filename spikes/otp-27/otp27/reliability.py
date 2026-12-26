"""Figures of the measured runs and the adoption rule of design.md."""

import json
from statistics import median

_BOOT = {"boot", "seconds", "ok"}
_RUN = {"boot", "run", "passed", "seconds", "failed_step"}


def _parse(text):
    boots, runs = [], []
    for line in filter(str.strip, text.splitlines()):
        entry = json.loads(line)
        if not isinstance(entry, dict) or set(entry) not in (_BOOT, _RUN):
            raise ValueError("not a reliability line")
        (runs if "run" in entry else boots).append(entry)
    return boots, runs


def _spread(entries):
    seconds = [entry["seconds"] for entry in entries]
    return {"median": median(seconds), "min": min(seconds), "max": max(seconds)} if seconds else None


def figures(text):
    boots, runs = _parse(text)
    failed = {}
    for entry in runs:
        if not entry["passed"]:
            failed[entry["failed_step"]] = failed.get(entry["failed_step"], 0) + 1
    return {
        "boots": len(boots),
        "runs": len(runs),
        "passed": sum(entry["passed"] is True for entry in runs),
        "failed_steps": failed,
        "boot_seconds": _spread(boots),
        "run_seconds": _spread(runs),
    }


def recommend(run_passed, found):
    if not run_passed or found["runs"] < 15 or found["boots"] < 3:
        return "DO NOT ADOPT"
    if found["passed"] == found["runs"]:
        return "ADOPT"
    if found["passed"] * 15 >= 13 * found["runs"]:
        return "ADOPT WITH LIMITS"
    return "DO NOT ADOPT"


def _line(write, **entry):
    write(json.dumps(entry) + "\n")


def _runs(number, machine, runs, play, write, clock):
    for run in range(1, runs + 1):
        started = clock()
        passed, failed_step = play(machine)
        seconds = round(clock() - started, 1)
        _line(write, boot=number, run=run, passed=passed, seconds=seconds, failed_step=failed_step)


def measure(boots, runs, boot, play, write, clock):
    """Boots from scratch `boots` times and plays `runs` runs on each; nothing is retried."""
    for number in range(1, boots + 1):
        started = clock()
        entered = False
        try:
            with boot() as machine:
                entered = True
                _line(write, boot=number, seconds=round(clock() - started, 1), ok=True)
                _runs(number, machine, runs, play, write, clock)
        except Exception:  # noqa: BLE001 - a boot that fails is a result, whatever broke it
            if entered:
                raise
            _line(write, boot=number, seconds=round(clock() - started, 1), ok=False)
            for run in range(1, runs + 1):
                _line(write, boot=number, run=run, passed=False, seconds=0, failed_step="booted")

"""Gate C locked phone rules (OTP-20): judge a run from its recorded times.

The input is a JSON file. Every time is in phone monotonic milliseconds:
`start`, `states: [{at, unlocked}]`, `event: {received, expires}`, `pulls: [{at, result}]` with
the result `blocked`, `event` or `empty`, `pushes: [{at}]`, `unlock`, `retrieved` and
`gone: {phone, page}`, the first time each was seen without the event.

Usage: gate_c_timing.py <run.json> [--event-at <seconds> --lifetime <seconds>]. The options judge
a short run of a debug build, whose record the check without options refuses. Stdlib only;
Python 3.8 compatible.
"""
from __future__ import annotations

import json
import sys

MINUTE_MILLIS = 60_000
EVENT_AT_MILLIS = 20 * MINUTE_MILLIS
EVENT_TOLERANCE_MILLIS = MINUTE_MILLIS
LIFETIME_MILLIS = 10 * MINUTE_MILLIS
MAX_STATE_GAP_MILLIS = 90_000
SHORT_TOLERANCE_MILLIS = 10_000
USAGE = "usage: gate_c_timing.py <run.json> [--event-at <seconds> --lifetime <seconds>]"


def _time(value):
    """A recorded time: an integer, and not a bool standing in for one."""
    if type(value) is not int:
        raise TypeError("not a time")
    return value


def _read(run):
    """The run with its types checked, so that no rule meets a value it cannot compare."""
    states = [(_time(state["at"]), state["unlocked"] is not False) for state in run["states"]]
    if not states:
        raise ValueError("no states")
    return {
        "start": _time(run["start"]),
        "states": sorted(states),
        "received": _time(run["event"]["received"]),
        "expires": _time(run["event"]["expires"]),
        "pulls": [(_time(pull["at"]), pull["result"]) for pull in run["pulls"]],
        "pushes": [_time(push["at"]) for push in run["pushes"]],
        "unlock": _time(run["unlock"]),
        "retrieved": _time(run["retrieved"]),
        "gone": {name: _time(run["gone"][name]) for name in ("phone", "page")},
    }


def _lock_problems(run):
    problems = []
    before = [(at, unlocked) for at, unlocked in run["states"] if at < run["unlock"]]
    if any(unlocked for _, unlocked in before):
        problems.append("the phone was unlocked before the unlock")
    times = [run["start"]] + [at for at, _ in before if at > run["start"]] + [run["unlock"]]
    if any(later - earlier > MAX_STATE_GAP_MILLIS for earlier, later in zip(times, times[1:])):
        problems.append("more than 90 s without a recorded phone state")
    return problems


class _Expected:
    """When the event must arrive and how long it must live; a short run has its own numbers."""

    def __init__(self, event_at=None, lifetime=None):
        self.short = event_at is not None
        self.event_at = event_at if self.short else EVENT_AT_MILLIS
        self.lifetime = lifetime if self.short else LIFETIME_MILLIS
        self.tolerance = SHORT_TOLERANCE_MILLIS if self.short else EVENT_TOLERANCE_MILLIS

    def arrival(self):
        if self.short:
            return "%d s within %d s" % (self.event_at // 1000, self.tolerance // 1000)
        return "minute 20 within 1 minute"


def _event_problems(run, expected):
    received, expires, unlock = run["received"], run["expires"], run["unlock"]
    problems = []
    if abs(received - run["start"] - expected.event_at) > expected.tolerance:
        problems.append("the event did not arrive at %s" % expected.arrival())
    if expires - received != expected.lifetime:
        problems.append("the lifetime of the event is not %d s" % (expected.lifetime // 1000))
    if not any(result == "blocked" and received <= at < unlock for at, result in run["pulls"]):
        problems.append("no blocked pull between the event and the unlock")
    return problems


def _retrieval_problems(run):
    retrieved = run["retrieved"]
    problems = []
    if any(at <= retrieved for at in run["pushes"]):
        problems.append("a push was sent before the retrieval")
    if retrieved < run["unlock"]:
        problems.append("the retrieval is before the unlock")
    if retrieved >= run["expires"]:
        problems.append("the retrieval is at or after the expiry")
    for name, at in run["gone"].items():
        if at < run["expires"]:
            problems.append("not shown to be gone after the expiry: %s" % name)
    return problems


def judge(run, event_at=None, lifetime=None):
    """Every broken rule of the run; empty means pass."""
    try:
        read = _read(run)
    except (KeyError, TypeError, ValueError):
        return ["missing or wrong field"]
    expected = _Expected(event_at, lifetime)
    return _lock_problems(read) + _event_problems(read, expected) + _retrieval_problems(read)


def _short_numbers(options):
    """The numbers of the two options in milliseconds; () without options, None when wrong."""
    if not options:
        return ()
    named = dict(zip(options[::2], options[1::2]))
    if len(options) != 4 or set(named) != {"--event-at", "--lifetime"}:
        return None
    try:
        return tuple(int(named[name]) * 1000 for name in ("--event-at", "--lifetime"))
    except ValueError:
        return None


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    numbers = _short_numbers(arguments[1:])
    if not arguments or numbers is None:
        print(USAGE)
        return 1
    try:
        with open(arguments[0], encoding="utf-8") as handle:
            run = json.load(handle)
    except (OSError, ValueError):
        print("locked phone run: FAIL, the input cannot be read")
        return 1
    problems = judge(run, *numbers)
    for problem in problems:
        print("locked phone run: FAIL, %s" % problem)
    if not problems:
        short = " (short run: event at %d s, lifetime %d s)" % tuple(n // 1000 for n in numbers) if numbers else ""
        print("locked phone run: pass%s" % short)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

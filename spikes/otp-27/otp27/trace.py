"""The trace of one run and the judge that decides whether it passed."""

import json
from dataclasses import dataclass


def _is(value):
    return lambda got: type(got) is type(value) and got == value


def _number(got):
    return type(got) in (int, float)


def _at_least(limit):
    return lambda got: type(got) is int and got >= limit


def _one_of(*values):
    return lambda got: got in values


def _between(low, high):
    return lambda got: type(got) is int and low <= got <= high


def _null(got):
    return got is None


def _session(mtu, changed):
    return {"class": _is("FULL"), "mtu": _is(mtu), "prefix_changed": changed}


# The trace table of design.md, one entry per position.
_RULES = (
    ("booted", {"api": _is(36), "seconds": _number}),
    ("sharing", {}),
    ("connected", {"mtu": _at_least(185), "found_ms": _number}),
    ("wrong-code", {"failed": _is(True), "client_peers": _is(0), "phone_peer": _is(False)}),
    ("enrolled", {"client": _is("active"), "phone": _is("ACTIVE"), "same_fingerprint": _is(True),
                  "ended_by": _one_of("phone", "client")}),
    ("session", _session(517, _null)),
    ("session", _session(185, _is(True))),
    ("pulled", {"count": _is(5), "same_events": _is(True), "bytes": _number, "fragments": _at_least(2)}),
    ("pushed", {"same_event": _is(True), "lifetime": _between(1, 600)}),
    ("acked", {"phone_logged": _is(True)}),
    ("revoked", {"phone_logged": _is(True)}),
    ("rejected", {"frame_type": _is(15), "protected_records": _is(0), "closed": _is(True)}),
    ("done", {}),
)

ORDER = tuple(step for step, _ in _RULES)
FIELDS = {step: tuple(rules) for step, rules in _RULES}


class Trace:
    def __init__(self, write, clock):
        self._write = write
        self._clock = clock
        self._start = clock()

    def step(self, name, **fields):
        if name not in FIELDS or set(fields) != set(FIELDS[name]):
            raise ValueError(f"not the fields of step {name}: {sorted(fields)}")
        self._line(name, fields)

    def failed(self, at, error):
        self._line("failed", {"at": at, "error": error})

    def _line(self, step, fields):
        elapsed = round((self._clock() - self._start) * 1000)
        self._write(json.dumps({"step": step, "ms": elapsed, **fields}) + "\n")


def problems_of(position, fields):
    """What is wrong with the fields of the step at this position in the table."""
    step, rules = _RULES[position]
    return [f"{step}: {name} is {fields.get(name)!r}" for name, holds in rules.items() if not holds(fields.get(name))]


@dataclass(frozen=True)
class Verdict:
    passed: bool
    problems: tuple


def judge_run(text):
    problems = []
    records = [_parse(line, problems) for line in text.splitlines() if line.strip()]
    if len(records) != len(ORDER):
        problems.append(f"{len(records)} lines instead of {len(ORDER)}")
    for record, (step, rules) in zip(records, _RULES):
        problems.extend(_check(record, step, rules))
    problems.extend(_falling(records))
    return Verdict(not problems, tuple(problems))


def _parse(line, problems):
    try:
        record = json.loads(line)
    except ValueError:
        record = None
    if not isinstance(record, dict):
        problems.append("a line is not a JSON object")
        return {}
    if record.get("step") == "failed":
        problems.append(f"{record.get('at')}: failed: {record.get('error')}")
    return record


def _check(record, step, rules):
    if record.get("step") != step:
        return [f"{step}: missing or out of order"]
    if set(record) != {"step", "ms", *rules}:
        return [f"{step}: wrong fields"]
    return [f"{step}: {name} is {record[name]!r}" for name, holds in rules.items() if not holds(record[name])]


def _falling(records):
    times = [record.get("ms") for record in records if record]
    if all(type(ms) is int for ms in times) and times == sorted(times):
        return []
    return ["ms is missing or falls"]

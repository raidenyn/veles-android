"""Judges a console log or a BLE trace. Pure: text in, verdict out."""

import json
import re
from collections import Counter
from dataclasses import dataclass

from otp26.lines import BadLine, parse, split_at_done

VECTOR_KINDS = ("rfc9382_anchor", "spake2_pairing")
OPERATIONS = ("start", "exchange", "confirm", "finish", "login")
MIN_SAMPLES = 5
MIN_MTU = 185
BLE_STEPS = (
    "advertising", "found", "connected", "mtu", "discovered",
    "subscribed", "notified", "written", "disconnected",
)
PANIC_TEXTS = ("Guru Meditation Error", "abort() was called", "panicked at", "stack overflow", "assert failed")
_GURU = re.compile(r"Guru Meditation Error:.*?\((\w+)\)")


@dataclass(frozen=True)
class Verdict:
    passed: bool
    problems: tuple


def _verdict(problems):
    return Verdict(not problems, tuple(problems))


def expected_vectors(crypto):
    return frozenset(f["id"] for f in crypto["fixtures"] if f["input"].get("kind") in VECTOR_KINDS)


def _named(events, name):
    return [event for event in events if event["event"] == name]


def _framing(events, target):
    boots = _named(events, "boot")
    if len(boots) != 1:
        return [f"expected one boot line, found {len(boots)}"]
    problems = []
    if boots[0]["target"] != target:
        problems.append(f"wrong target {boots[0]['target']!r}, expected {target!r}")
    if not _named(events, "done"):
        problems.append("no done line")
    elif events[0]["event"] != "boot":
        problems.append("a result came before the boot line")
    return problems


def _vector_ids(events, expected):
    seen = Counter(event["id"] for event in _named(events, "vector"))
    problems = [f"missing vector {i}" for i in sorted(expected - set(seen))]
    problems += [f"unknown vector {i}" for i in sorted(set(seen) - expected)]
    problems += [f"repeated vector {i}" for i, n in sorted(seen.items()) if n > 1]
    failed = [e["id"] for e in _named(events, "vector") if e["result"] != "pass"]
    return problems + [f"failed vector {i}" for i in failed]


def _counts(events):
    vectors = _named(events, "vector")
    passed = sum(event["result"] == "pass" for event in vectors)
    counted = (passed, len(vectors) - passed)
    wrong = [e for e in _named(events, "done") if (e["passed"], e["failed"]) != counted]
    return [f"the count in done differs from the {counted} vector lines"] if wrong else []


def _measurements(events):
    seen = Counter(event["op"] for event in _named(events, "timing"))
    problems = [f"fewer than {MIN_SAMPLES} samples of {op}" for op in OPERATIONS if seen[op] < MIN_SAMPLES]
    if len(_named(events, "memory")) != 1:
        problems.append("expected one memory line")
    return problems


def _linked(events, target):
    if target == "esp32s3" and not _named(events, "ble-linked"):
        return ["no ble-linked line before done"]
    return []


def _panics(head):
    return [f"panic before done: {text}" for text in PANIC_TEXTS if text in head]


def judge_spake2(text, target, expected):
    """Judges everything up to the first `done`; what follows never changes the verdict."""
    head, _ = split_at_done(text)
    try:
        events = parse(head)
    except BadLine as error:
        return _verdict([str(error), *_panics(head)])
    return _verdict(
        _framing(events, target)
        + _vector_ids(events, expected)
        + _counts(events)
        + _measurements(events)
        + _linked(events, target)
        + _panics(head)
    )


def radio_outcome(text):
    """What the controller start after `done` led to."""
    _, tail = split_at_done(text)
    if '"event": "radio-up"' in tail or '"event":"radio-up"' in tail:
        return "radio-up"
    panic = _GURU.search(tail)
    return f"panic: {panic.group(1)}" if panic else "no result"


def _trace(text):
    steps, problems = [], []
    for line in text.replace("\r", "").split("\n"):
        if not line.startswith("{"):
            continue
        try:
            steps.append(json.loads(line))
        except json.JSONDecodeError:
            problems.append(f"malformed trace line: {line[:60]!r}")
    return steps, problems


def _mtu(step):
    value = step.get("value")
    if isinstance(value, int) and value >= MIN_MTU:
        return []
    return [f"MTU {value} is below {MIN_MTU}"]


def _payload(step):
    if step.get("length") and step.get("sent") and step.get("sent") == step.get("received"):
        return []
    return [f"the {step['step']} payload differs from what was sent"]


_STEP_CHECKS = {"mtu": _mtu, "notified": _payload, "written": _payload}


def judge_ble(trace):
    steps, problems = _trace(trace)
    names = tuple(step.get("step") for step in steps)
    if names != BLE_STEPS:
        problems.append(f"steps {list(names)} differ from {list(BLE_STEPS)}")
    for step in steps:
        check = _STEP_CHECKS.get(step.get("step"))
        problems += check(step) if check else []
    return _verdict(problems)

"""The timing model, the summary of a run's measurements and the go/no-go rule.

Under `-icount shift=0` one instruction advances virtual time by 1 ns, so `ns` is the
instruction count.
"""

import statistics
from dataclasses import asdict, dataclass

from otp26.lines import parse

CPI = 1.5
CPU_HZ = 240_000_000
SPREAD = 0.5
LOGIN_LIMIT_MS = 2000.0
HEAP_LIMIT = 32 * 1024
STACK_LIMIT = 16 * 1024


@dataclass(frozen=True)
class Estimate:
    instructions: int
    low_ms: float
    mid_ms: float
    high_ms: float


def estimate(instructions):
    mid = instructions * CPI / CPU_HZ * 1000
    return Estimate(instructions, mid * (1 - SPREAD), mid, mid * (1 + SPREAD))


def builds(text):
    """Variant to exit code, from the `build` lines."""
    return {e["variant"]: e["exit"] for e in parse(text) if e["event"] == "build"}


def _operation(values):
    median = statistics.median_low(values)
    return {
        "samples": len(values),
        "median": median,
        "min": min(values),
        "max": max(values),
        "estimate": asdict(estimate(median)),
    }


def summarise(events):
    samples = {}
    memory = {}
    for event in events:
        if event["event"] == "timing":
            samples.setdefault(event["op"], []).append(event["ns"])
        if event["event"] == "memory":
            memory = {key: value for key, value in event.items() if key != "event"}
    return {"operations": {op: _operation(values) for op, values in samples.items()}, "memory": memory}


def _get(data, *keys):
    for key in keys:
        data = data.get(key) if isinstance(data, dict) else None
    return data


def _within(value, limit):
    return value is not None and value <= limit


def _rules(summary):
    qemu = _get(summary, "qemu")
    memory = _get(qemu, "memory")
    return {
        "1": _get(qemu, "verdict", "passed") is True,
        "2": _get(summary, "builds") == {"plain": 0, "qemu": 0} and _get(qemu, "booted") is True,
        "3": _get(summary, "ble", "verdict", "passed") is True,
        "4": _within(_get(qemu, "operations", "login", "estimate", "high_ms"), LOGIN_LIMIT_MS),
        "5": _within(_get(memory, "peak_heap"), HEAP_LIMIT) and _within(_get(memory, "stack_peak"), STACK_LIMIT),
    }


def recommend(summary):
    """GO or NO-GO by rules 1 to 5 of the design, with the numbers of the failed rules."""
    failed = [number for number, holds in _rules(summary).items() if not holds]
    return ("NO-GO" if failed else "GO"), failed

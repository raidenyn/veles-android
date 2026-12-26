"""Synthetic console logs and BLE traces for the driver tests."""

import json

from otp26.lines import PREFIX

IDS = frozenset({"anchor", "pairing", "negative"})
OPERATIONS = ("start", "exchange", "confirm", "finish", "login")


def line(event, **fields):
    return PREFIX + json.dumps({"event": event, **fields})


def boot(target):
    return line("boot", target=target, idf="v5.5.7")


def vectors(ids=None, result="pass"):
    return [line("vector", id=i, result=result) for i in sorted(IDS if ids is None else ids)]


def timings(samples=5, ns=1_000_000):
    return [line("timing", op=op, sample=n, ns=ns) for n in range(samples) for op in OPERATIONS]


def memory(peak_heap=4096, stack_peak=9000):
    return line(
        "memory",
        peak_heap=peak_heap,
        peak_heap_absolute=peak_heap + 20000,
        stack_peak=stack_peak,
        free_heap_min=200000,
    )


def done(passed=len(IDS), failed=0):
    return line("done", passed=passed, failed=failed)


def good_lines(target="esp32s3"):
    linked = [line("ble-linked", crate="esp32-nimble 0.14.0")] if target == "esp32s3" else []
    return [boot(target), *vectors(), *timings(), memory(), *linked, done()]


def good_log(target="esp32s3"):
    return "\n".join(good_lines(target)) + "\n"


def ble_steps():
    payload = {"sent": "ab" * 32, "received": "ab" * 32, "length": 244}
    extra = {"mtu": {"value": 247}, "notified": payload, "written": payload}
    names = (
        "advertising", "found", "connected", "mtu", "discovered",
        "subscribed", "notified", "written", "disconnected",
    )
    return [{"step": name, **extra.get(name, {})} for name in names]


def ble_trace(steps=None):
    return "".join(json.dumps(step) + "\n" for step in (ble_steps() if steps is None else steps))

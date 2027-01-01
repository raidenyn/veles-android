"""Judge of the pairing benchmark record (OTP-21).

A record holds the times that one endpoint needed for its own work in each of 100 pairings, after a
warm-up of 10. A device passes only when every time is below 1000 ms. The judge measures nothing.

Stdlib only; Python 3.8 compatible; run from the repository root with
``python3 docs/checks/pairing_benchmark.py <record.json>``.
"""
from __future__ import annotations

import json
import math
import sys

SCHEMA = 1
WARMUP = 10
PAIRINGS = 100
LIMIT_MS = 1000
ENDPOINTS = ("phone", "browser")
NAMES = ("device", "system", "commit")


def _positive(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def _identity_problems(record):
    problems = []
    if record.get("schema") != SCHEMA:
        problems.append("needs schema %d" % SCHEMA)
    for name in NAMES:
        value = record.get(name)
        if not isinstance(value, str) or not value.strip():
            problems.append("missing %s" % name)
    versions = record.get("versions")
    if not isinstance(versions, dict) or not versions:
        problems.append("missing versions")
    if record.get("endpoint") not in ENDPOINTS:
        problems.append("endpoint must be phone or browser")
    if record.get("warmup") != WARMUP:
        problems.append("needs a warm-up of %d" % WARMUP)
    return problems


def _time_problems(times):
    if not isinstance(times, list) or not all(_positive(value) for value in times):
        return ["times must be positive numbers"]
    if len(times) != PAIRINGS:
        return ["needs exactly %d times, has %d" % (PAIRINGS, len(times))]
    slowest = max(times)
    if slowest >= LIMIT_MS:
        return ["one pairing took %s ms; the limit is below %d ms" % (slowest, LIMIT_MS)]
    return []


def judge(record):
    """Every reason why the record does not pass; empty means it passes."""
    if not isinstance(record, dict):
        return ["the record must be an object"]
    return _identity_problems(record) + _time_problems(record.get("times_ms"))


def _median(times):
    ordered = sorted(times)
    middle = len(ordered) // 2
    return (ordered[middle - 1] + ordered[middle]) / 2


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    if len(arguments) != 1:
        print("usage: pairing_benchmark.py <record.json>", file=sys.stderr)
        return 2
    try:
        with open(arguments[0], encoding="utf-8") as handle:
            record = json.load(handle)
        problems = judge(record)
    except (OSError, ValueError) as error:
        problems = ["cannot read the record: %s" % type(error).__name__]
    for problem in problems:
        print("error %s" % problem)
    if problems:
        return 1
    times = record["times_ms"]
    print("%s: PASS, slowest %s ms, median %s ms" % (record["device"], max(times), _median(times)))
    return 0


if __name__ == "__main__":
    sys.exit(main())

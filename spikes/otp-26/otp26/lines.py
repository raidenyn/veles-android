"""The result lines the applications print: `@@otp26 ` followed by one JSON object."""

import json

PREFIX = "@@otp26 "
_NUMBER = (int,)
_MAYBE_NUMBER = (int, type(None))
_FIELDS = {
    "boot": {"target": (str,), "idf": (str,)},
    "vector": {"id": (str,), "result": (str,)},
    "timing": {"op": (str,), "sample": _NUMBER, "ns": _NUMBER},
    "memory": {
        "peak_heap": _NUMBER,
        "peak_heap_absolute": _NUMBER,
        "stack_peak": _MAYBE_NUMBER,
        "free_heap_min": _MAYBE_NUMBER,
    },
    "ble-linked": {"crate": (str,)},
    "build": {"variant": (str,), "exit": _NUMBER},
    "done": {"passed": _NUMBER, "failed": _NUMBER},
    "radio-attempt": {},
    "radio-up": {},
}


class BadLine(ValueError):
    """A line that carries the prefix but is not a whole, known result."""


def _event(body):
    try:
        event = json.loads(body)
    except json.JSONDecodeError as error:
        raise BadLine(f"malformed result line: {body[:60]!r}") from error
    name = event.get("event") if isinstance(event, dict) else None
    fields = _FIELDS.get(name) if isinstance(name, str) else None
    if fields is None:
        raise BadLine(f"unknown result line: {body[:60]!r}")
    if any(key not in event or not isinstance(event[key], kinds) for key, kinds in fields.items()):
        raise BadLine(f"incomplete {name} line")
    return event


def _lines(text):
    return text.replace("\r", "").split("\n")


def _result(line):
    """The event of one console line, or None for log text."""
    start = line.find(PREFIX)
    return None if start < 0 else _event(line[start + len(PREFIX) :])


def parse(text):
    """Every result line in order."""
    return [event for event in map(_result, _lines(text)) if event is not None]


def _is_done(line):
    try:
        event = _result(line)
    except BadLine:
        return False
    return event is not None and event["event"] == "done"


def split_at_done(text):
    """The text up to and including the first `done` line, and the text after it."""
    lines = _lines(text)
    for index, line in enumerate(lines):
        if _is_done(line):
            return "\n".join(lines[: index + 1]), "\n".join(lines[index + 1 :])
    return "\n".join(lines), ""

#!/usr/bin/env python3
"""Open release gates as a Markdown block, read from the Gate D matrix.

The release workflow puts the block into the release notes and the job summary, so that the owner
sees what is open before a publication is approved. It blocks nothing; it fails only when the
matrix cannot be read.

Stdlib only; Python 3.8 compatible.
"""
from __future__ import annotations

import argparse
import json
import sys

UNFINISHED = ("NOT RUN", "FAIL")


def _text(holder, name):
    value = holder.get(name) if isinstance(holder, dict) else None
    if not isinstance(value, str) or not value:
        raise ValueError("no %s" % name)
    return value


def _unfinished(rows):
    if not isinstance(rows, list):
        raise ValueError("no rows")
    pairs = [(_text(row, "id"), _text(row, "status")) for row in rows]
    return [row_id for row_id, status in pairs if status in UNFINISHED]


def render(matrix):
    """The block; raises ValueError when the matrix lacks a decision or a row id or status."""
    gate_d = _text(matrix, "decision")
    gate_b = _text(matrix.get("gate_b"), "decision")
    open_rows = _unfinished(matrix.get("rows"))
    if gate_b == "ACCEPTED" and gate_d == "ACCEPTED":
        return "Release gates: Gate B and Gate D are accepted.\n"
    lines = [
        "This is an early version, not the stable release.",
        "",
        "- Gate B: %s" % gate_b,
        "- Gate D: %s" % gate_d,
    ]
    if open_rows:
        lines.extend(["", "Rows without a passing result:", ""])
        lines.extend("- `%s`" % row_id for row_id in open_rows)
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Write the open release gates as Markdown.")
    parser.add_argument("--matrix", required=True, help="the Gate D matrix")
    parser.add_argument("--output", required=True, help="the Markdown file to write")
    arguments = parser.parse_args(argv)
    try:
        with open(arguments.matrix, encoding="utf-8") as handle:
            matrix = json.load(handle)
        if not isinstance(matrix, dict):
            raise ValueError("the matrix must be an object")
        block = render(matrix)
        with open(arguments.output, "w", encoding="utf-8") as handle:
            handle.write(block)
    except (OSError, ValueError) as error:
        print("error cannot list the open gates: %s" % error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

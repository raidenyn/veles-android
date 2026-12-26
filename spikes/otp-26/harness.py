#!/usr/bin/env python3
"""The watch feasibility harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import os
import sys
from pathlib import Path

from otp26 import legs, tools
from otp26.paths import REPO, cache_dir
from otp26.pins import load
from otp26.verdict import radio_outcome


def _setup(context):
    tools.setup(load(), context.cache, context.run, REPO)
    print(f"ready: {context.cache}")
    return 0


def _report(result):
    for problem in result.verdict.problems:
        print(f"{result.name}: {problem}")
    print(f"{result.name}: {'PASS' if result.verdict.passed else 'FAIL'}")
    return result.verdict.passed


def _context(context):
    return legs.Context(context.cache, REPO, load(), context.run)


def _leg(run_leg):
    def command(context):
        return 0 if _report(run_leg(_context(context))) else 1

    return command


def _qemu(context):
    judged, plain, wall = legs.run_qemu(_context(context))
    passed = [_report(judged), _report(wall)]
    print(f"controller start: {radio_outcome(judged.log)}")
    print(f"plain image, not judged, last line: {(plain.log.strip().splitlines() or ['none'])[-1]}")
    return 0 if all(passed) else 1


COMMANDS = {
    "setup": _setup,
    "linux": _leg(legs.run_linux),
    "ble": _leg(legs.run_ble),
    "firmware": _leg(legs.run_firmware),
    "qemu": _qemu,
}


def _parser():
    parser = argparse.ArgumentParser(prog="harness.py", description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    return parser


def _keep_temporary_files_in(folder):
    """`/tmp` is often a small memory disk, and pip and the builds unpack a lot."""
    if "TMPDIR" not in os.environ:
        folder.mkdir(parents=True, exist_ok=True)
        os.environ["TMPDIR"] = str(folder)


def main(argv, run=tools.run):
    try:
        arguments = _parser().parse_args(argv)
    except SystemExit as stop:
        return int(stop.code or 0)
    try:
        cache = cache_dir(os.environ, Path.home())
        _keep_temporary_files_in(cache / "tmp")
        context = argparse.Namespace(cache=cache, run=run, arguments=arguments)
        return COMMANDS[arguments.command](context)
    except (tools.ToolError, ValueError) as error:
        print(f"harness: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

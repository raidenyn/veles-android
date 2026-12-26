#!/usr/bin/env python3
"""The watch feasibility harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import os
import sys
from pathlib import Path

from otp26 import tools
from otp26.paths import REPO, cache_dir
from otp26.pins import load


def _setup(context):
    tools.setup(load(), context.cache, context.run, REPO)
    print(f"ready: {context.cache}")
    return 0


COMMANDS = {"setup": _setup}


def _parser():
    parser = argparse.ArgumentParser(prog="harness.py", description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    return parser


def main(argv, run=tools.run):
    try:
        arguments = _parser().parse_args(argv)
    except SystemExit as stop:
        return int(stop.code or 0)
    try:
        cache = cache_dir(os.environ, Path.home())
        context = argparse.Namespace(cache=cache, run=run, arguments=arguments)
        return COMMANDS[arguments.command](context)
    except (tools.ToolError, ValueError) as error:
        print(f"harness: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

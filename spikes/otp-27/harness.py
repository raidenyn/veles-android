#!/usr/bin/env python3
"""The virtual-BLE end-to-end harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import os
import sys
import urllib.request
from pathlib import Path

from otp27 import evidence, tools
from otp27.paths import REPO, ROOT, cache_dir
from otp27.pins import load

EVIDENCE = ROOT / "evidence"


def _setup(context):
    tools.setup(load(), context.cache, context.arguments.accept, context.run, urllib.request.urlopen)
    print(f"ready: {context.cache}")
    return 0


def _build(context):
    tools.build(REPO, context.cache, context.run)
    apk = tools.require_built(REPO)
    print(f"built: {apk.relative_to(REPO)}")
    return 0


def _check(context):
    problems = evidence.check(EVIDENCE)
    for problem in problems:
        print(f"check: {problem}")
    print(f"check: {'FAIL' if problems else 'PASS'}")
    return 1 if problems else 0


COMMANDS = {"setup": _setup, "build": _build, "check": _check}


def _parser():
    parser = argparse.ArgumentParser(prog="harness.py", description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    parser.add_argument(
        tools.LICENCE, dest="accept", action="store_true", help="accept the Android SDK licence (with `setup`)"
    )
    parser.add_argument("--record", action="store_true", help="write the evidence (with `all`)")
    return parser


def _keep_temporary_files_in(folder):
    """`/tmp` is often a small memory disk, and the builds unpack a lot."""
    if "TMPDIR" not in os.environ:
        folder.mkdir(parents=True, exist_ok=True)
        os.environ["TMPDIR"] = str(folder)


def main(argv, run=tools.run):
    parser = _parser()
    try:
        arguments = parser.parse_args(argv)
        if arguments.record and arguments.command != "all":
            parser.error("--record belongs to `all`")
    except SystemExit as stop:
        return int(stop.code or 0)
    try:
        cache = cache_dir(os.environ, Path.home())
        if arguments.command != "check":
            _keep_temporary_files_in(cache / "tmp")
        context = argparse.Namespace(cache=cache, run=run, arguments=arguments)
        return COMMANDS[arguments.command](context)
    except (tools.ToolError, ValueError) as error:
        print(f"harness: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

#!/usr/bin/env python3
"""The watch feasibility harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import getpass
import json
import os
import platform
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from otp26 import evidence, facts, legs, tools
from otp26.normalise import scrub
from otp26.paths import REPO, ROOT, cache_dir
from otp26.pins import load
from otp26.verdict import Verdict, radio_outcome

EVIDENCE = ROOT / "evidence"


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


def _report_qemu(judged, plain, wall):
    passed = [_report(judged), _report(wall)]
    print(f"controller start: {radio_outcome(judged.log)}")
    print(f"plain image, not judged, last line: {(plain.log.strip().splitlines() or ['none'])[-1]}")
    return all(passed)


def _qemu(context):
    return 0 if _report_qemu(*legs.run_qemu(_context(context))) else 1


def _crypto():
    return json.loads((REPO / "protocol/v1/fixtures/crypto.json").read_text())


def _not_booted(reason):
    log = f"not booted: {reason}\n"
    return tuple(
        legs.LegResult(name, log, Verdict(False, (reason,))) for name in ("qemu", "qemu-plain", "qemu-wall")
    )


def _run_all(leg):
    """The host legs run together; the firmware build has the machine to itself."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        host = [pool.submit(run_leg, leg) for run_leg in (legs.run_linux, legs.run_ble)]
        linux, ble = (future.result() for future in host)
    firmware = legs.run_firmware(leg)
    images = all(legs.image_path(leg.cache, v).is_file() for v in legs.VARIANTS)
    emulated = legs.run_qemu(leg) if images else _not_booted("the firmware was not built")
    return linux, ble, firmware, emulated


def _scrubbed(context, text):
    return scrub(
        text, str(REPO), str(context.cache), str(Path.home()), getpass.getuser(), platform.node()
    )


def _record(context, leg, results):
    logs = {result.name: _scrubbed(context, result.log) for result in results}
    logs["firmware-build"] = logs.pop("firmware")
    recorded = {
        "host": facts.this_host(),
        "tools": facts.tool_facts(leg),
        "firmware": facts.image_sizes(logs["firmware-build"]),
    }
    evidence.record(EVIDENCE, logs, _crypto(), recorded)


def _all(context):
    tools.setup(load(), context.cache, context.run, REPO)
    leg = _context(context)
    linux, ble, firmware, emulated = _run_all(leg)
    passed = [_report(linux), _report(ble), _report(firmware), _report_qemu(*emulated)]
    if context.arguments.record:
        _record(context, leg, [linux, ble, firmware, *emulated])
        print(f"recorded in {EVIDENCE}")
    return 0 if all(passed) else 1


def _check(context):
    problems = evidence.check(EVIDENCE, _crypto())
    for problem in problems:
        print(f"check: {problem}")
    print(f"check: {'FAIL' if problems else 'PASS'}")
    return 1 if problems else 0


COMMANDS = {
    "setup": _setup,
    "linux": _leg(legs.run_linux),
    "ble": _leg(legs.run_ble),
    "firmware": _leg(legs.run_firmware),
    "qemu": _qemu,
    "all": _all,
    "check": _check,
}


def _parser():
    parser = argparse.ArgumentParser(prog="harness.py", description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    parser.add_argument("--record", action="store_true", help="write the evidence (with `all`)")
    return parser


def _keep_temporary_files_in(folder):
    """`/tmp` is often a small memory disk, and pip and the builds unpack a lot."""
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

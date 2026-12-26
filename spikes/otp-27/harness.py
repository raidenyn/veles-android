#!/usr/bin/env python3
"""The virtual-BLE end-to-end harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import os
import shutil
import signal
import sys
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from otp27 import emulator, evidence, scenario, tools
from otp27.paths import REPO, ROOT, cache_dir
from otp27.phone import Missing, Phone
from otp27.pins import load
from otp27.trace import Trace, judge_run
from otp27.watch import Watch, WatchError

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


@dataclass
class Result:
    """One judged run: the logs as recorded, and the values no log may hold."""

    passed: bool
    logs: dict
    secrets: tuple
    problems: tuple


def _client(context):
    return ["node", str(ROOT / "client/run.mjs"), str(REPO), str(context.cache)]


def _prepared(context):
    """The phone with the app installed, after `setup` and `build` were checked."""
    pins = load()
    tools.require_ready(pins, context.cache, context.run)
    return pins, tools.require_built(REPO)


def _booted(context, pins):
    return emulator.booted(context.cache, pins, tools.kvm_group(), context.run, time.sleep, time.monotonic)


def _install(machine, apk):
    shutil.copy(apk, machine.folder / "app.apk")
    phone = Phone(machine.adb, time.sleep)
    phone.install("/work/app.apk")
    return phone


def _play(context, machine, phone, write):
    """The 13 steps against a booted phone."""
    trace = Trace(write, time.monotonic)
    api = int(machine.adb("shell", "getprop", "ro.build.version.sdk").strip())
    trace.step("booted", api=api, seconds=machine.seconds)
    with Watch(_client(context), machine.link_argv()) as watch:
        outcome = scenario.play(phone, watch, trace)
    return outcome, watch.link_events()


def _judged_run(context, pins, apk):
    lines = []

    def write(line):
        lines.append(line)
        print(line, end="")

    with _booted(context, pins) as machine:
        phone = _install(machine, apk)
        outcome, link = _play(context, machine, phone, write)
        probe = phone.probe_log()
    verdict = judge_run("".join(lines))
    logs = {"run": "".join(lines), "link": link, "phone": probe}
    return Result(outcome.passed and verdict.passed, logs, outcome.secrets, verdict.problems)


def _report(result):
    for problem in result.problems:
        print(f"run: {problem}")
    print(f"run: {'PASS' if result.passed else 'FAIL'}")
    return 0 if result.passed else 1


def _run(context):
    return _report(_judged_run(context, *_prepared(context)))


def _check(context):
    problems = evidence.check(EVIDENCE)
    for problem in problems:
        print(f"check: {problem}")
    print(f"check: {'FAIL' if problems else 'PASS'}")
    return 1 if problems else 0


COMMANDS = {"setup": _setup, "build": _build, "run": _run, "check": _check}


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
    except (tools.ToolError, ValueError, Missing, WatchError, OSError) as error:
        print(f"harness: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    # A termination unwinds like Ctrl-C, so that the container and the client are stopped.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)

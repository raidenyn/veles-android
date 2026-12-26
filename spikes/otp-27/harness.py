#!/usr/bin/env python3
"""The virtual-BLE end-to-end harness. Exit codes: 0 pass, 1 failed check, 2 missing tool or usage."""

import argparse
import contextlib
import getpass
import os
import platform
import shutil
import signal
import sys
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from otp27 import emulator, evidence, facts, reliability, scenario, tools
from otp27.normalise import redact_probe, scrub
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


@contextlib.contextmanager
def _ready_phone(context, pins, apk):
    with _booted(context, pins) as machine:
        yield machine, _install(machine, apk)


def _measured_run(context, booted):
    """One run of the reliability measurement, on a phone that is already up."""
    machine, phone = booted
    lines = []
    try:
        outcome, _ = _play(context, machine, phone, lines.append)
    except (tools.ToolError, Missing, WatchError, OSError, ValueError):
        return False, "booted"
    passed = outcome.passed and judge_run("".join(lines)).passed
    return passed, outcome.failed_step


def _measure(context, pins, apk, boots, runs):
    lines = []

    def write(line):
        lines.append(line)
        print(line, end="", flush=True)

    reliability.measure(
        boots, runs,
        lambda: _ready_phone(context, pins, apk),
        lambda booted: _measured_run(context, booted),
        write, time.monotonic,
    )
    return "".join(lines)


def _reliability(context):
    log = _measure(context, *_prepared(context), context.arguments.boots, context.arguments.runs)
    found = reliability.figures(log)
    print(f"reliability: {found['passed']} of {found['runs']} runs passed over {found['boots']} boots")
    return 0 if found["passed"] == found["runs"] else 1


def _scrubbed(context, text):
    return scrub(text, str(REPO), str(context.cache), str(Path.home()), getpass.getuser(), platform.node())


def _record(context, apk, result, measured):
    logs = {**result.logs, "phone": redact_probe(result.logs["phone"]), "reliability": measured}
    logs = {name: _scrubbed(context, text) for name, text in logs.items()}
    recorded = {"host": facts.host(), "tools": facts.tools(context.run), "apk": facts.apk(REPO, apk, context.run)}
    evidence.record(EVIDENCE, logs, recorded, result.secrets)
    print(f"recorded in {EVIDENCE.relative_to(REPO)}")


def _all(context):
    _setup(context)
    _build(context)
    pins, apk = _prepared(context)
    result = _judged_run(context, pins, apk)
    judged = _report(result)
    measured = _measure(context, pins, apk, 3, 5)
    if context.arguments.record:
        _record(context, apk, result, measured)
    found = reliability.figures(measured)
    print(f"recommendation: {reliability.recommend(result.passed, found)}")
    return 0 if judged == 0 and found["passed"] == found["runs"] else 1


def _check(context):
    problems = evidence.check(EVIDENCE)
    for problem in problems:
        print(f"check: {problem}")
    print(f"check: {'FAIL' if problems else 'PASS'}")
    return 1 if problems else 0


COMMANDS = {
    "setup": _setup, "build": _build, "run": _run, "reliability": _reliability, "all": _all, "check": _check,
}


def _parser():
    parser = argparse.ArgumentParser(prog="harness.py", description=__doc__)
    parser.add_argument("command", choices=sorted(COMMANDS))
    parser.add_argument(
        tools.LICENCE, dest="accept", action="store_true", help="accept the Android SDK licence (with `setup`)"
    )
    parser.add_argument("--record", action="store_true", help="write the evidence (with `all`)")
    parser.add_argument("--boots", type=int, default=3, help="boots to measure (with `reliability`)")
    parser.add_argument("--runs", type=int, default=5, help="runs on each boot (with `reliability`)")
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


def _interrupt(number, frame):
    signal.signal(number, signal.SIG_IGN)  # a second one must not cut the cleanup short
    raise KeyboardInterrupt


def unwind_on_signals(install=signal.signal, current=signal.getsignal):
    """A termination or a closed terminal unwinds like Ctrl-C: container and client are stopped."""
    for number in (signal.SIGTERM, signal.SIGHUP):
        if current(number) != signal.SIG_IGN:  # `nohup` keeps its meaning
            install(number, _interrupt)


if __name__ == "__main__":
    unwind_on_signals()
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)

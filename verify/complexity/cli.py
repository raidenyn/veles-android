"""The cognitive complexity check: `python3 -I verify/complexity/cli.py <command>`."""
import argparse
import os
import sys
import time
from pathlib import Path
from typing import NamedTuple

FOLDER = Path(__file__).resolve().parent
sys.path.insert(0, str(FOLDER))

import baseline  # noqa: E402
import measure  # noqa: E402
import ratchet  # noqa: E402
import script  # noqa: E402
import sources  # noqa: E402
import toolbox  # noqa: E402
from baseline import TOOL_ORDER, InputError  # noqa: E402

OWN = "verify/complexity/baseline.tsv"
VERSIONS = "android/gradle/libs.versions.toml"
UPDATE_HINT = "complexity: to update the baseline: python3 -I verify/complexity/cli.py update"

Services = NamedTuple("Services", [("box", object), ("clock", object), ("measure", object)])
Plan = NamedTuple(
    "Plan",
    [
        ("mode", str),
        ("reason", str),
        ("base", object),  # the merge base, or None
        ("paths", list),  # the files to measure
        ("considered", object),  # the paths whose entries are judged; None means all
        ("own", object),  # Baseline or None when the file is missing
        ("listed", object),  # the base's Baseline or None
    ],
)


class Context:
    def __init__(self, env, out, root, services):
        self.env, self.out, self.root = env, out, Path(root)
        self.config = baseline.load_config(FOLDER)
        self.tools = baseline.read_json(FOLDER / "tools.json")
        self.setup = baseline.setup_line(self.config, self.tools)
        self.repo = sources.Repo(self.root, self.config)
        self.services = services or _real_services(env)

    def parse(self, data, path=OWN):
        try:
            return baseline.parse(data.decode("utf-8"), self.config.limit)
        except UnicodeDecodeError as error:
            raise InputError("{} is not UTF-8: {}".format(path, error))

    def own_baseline(self):
        path = self.root / OWN
        return self.parse(path.read_bytes()) if path.is_file() else None

    def base_baseline(self, base):
        if base is None:
            return None
        data = self.repo.read_at(base, [OWN]).get(OWN)
        return None if data is None else self.parse(data, "the merge base's " + OWN)

    def check_detekt(self):
        path = self.root / VERSIONS
        if path.is_file():
            toolbox.check_detekt_pin(self.tools, path.read_text("utf-8"))

    def run_tools(self, head, base, named):
        deadline = measure.Deadline(self.config.time_limit, self.services.clock)
        run = measure.runner(deadline)
        return self.services.measure(head, base, self.config, self.services.box, run, named)

    def contents(self, paths):
        return {path: self.repo.read(path) for path in paths}


def _real_services(env):
    box = toolbox.real_toolbox(FOLDER, env)
    return Services(box, time.monotonic, measure.measure_all)


def _entry_paths(document):
    return {entry.path for entry in document.entries} if document else set()


def _differing(own, listed):
    """Paths whose entries are not the same in the own and the base's baseline."""
    before = set(listed.entries) if listed else set()
    after = set(own.entries) if own else set()
    return {entry.path for entry in before ^ after}


def _tool_changed(changed):
    for path in changed:
        inside = path.startswith("verify/complexity/") and not path.startswith("verify/complexity/tests/")
        if inside and path != OWN:
            return path
    return None


def _full_reason(context, full, base, own, listed, changed):
    if full:
        return "asked for with --full"
    if base is None:
        return "no merge base"
    if listed is None:
        return "no baseline at the merge base"
    if listed.setup != context.setup or (own and own.setup != context.setup):
        return "the setup line differs"
    tool = _tool_changed(changed)
    return "{} changed".format(tool) if tool else ""


def plan_check(context, full, require_base, ref):
    base = context.repo.merge_base(ref)
    if base is None and require_base:
        raise InputError("no merge base with {}".format(ref))
    own, listed = context.own_baseline(), context.base_baseline(base)
    changed = context.repo.changed(base) if base else []
    reason = _full_reason(context, full, base, own, listed, changed)
    if reason:
        return Plan("full", reason, base, context.repo.files(), None, own, listed)
    wanted = set(changed) | _differing(own, listed)
    present = sorted(p for p in wanted if context.repo.measured(p))
    return Plan("incremental", "", base, present, wanted, own, listed)


def _within(entries, considered):
    if considered is None:
        return list(entries)
    return [entry for entry in entries if entry.path in considered]


def _base_entries(context, plan, measured):
    if plan.listed is None:
        return None
    if plan.listed.setup != context.setup:
        return ratchet.entries_above(measured.base, context.config.limit)
    return _within(plan.listed.entries, plan.considered)


def _measure(context, plan):
    head = context.contents(plan.paths)
    base = {}
    if plan.listed is not None and plan.listed.setup != context.setup:
        base = context.repo.read_at(plan.base, context.repo.files_at(plan.base))
    if not head and not base:
        return measure.Measured([], [], [])
    named = _entry_paths(plan.own) | _entry_paths(plan.listed)
    if any(context.config.language(p) == "kotlin" for p in head):
        context.check_detekt()
    return context.run_tools(head, base, named)


def _ceiling(context):
    return lambda path: script.CEILING if context.config.language(path) == "script" else None


def _own_entries(context, plan):
    """The own entries to compare, or None when the file cannot be compared."""
    if plan.own is None:
        return None if plan.listed is not None else []
    if plan.own.setup != context.setup:
        return None
    return _within(plan.own.entries, plan.considered)


def judge(context, plan, measured):
    scores = measured.head
    return ratchet.judge(
        _base_entries(context, plan, measured),
        _own_entries(context, plan),
        scores,
        context.config.limit,
        ceiling=_ceiling(context),
    )


def _file_findings(context, plan):
    if plan.own is None and plan.listed is not None:
        return ["{} is missing".format(OWN)]
    if plan.own is not None and plan.own.setup != context.setup:
        return ["baseline out of date: its setup line differs"]
    return []


def _describe(finding, limit):
    where = "{}:{}".format(finding.path, finding.line) if finding.line else finding.path
    head = "{} {} scores {}".format(where, finding.name, finding.score)
    if finding.kind == "new":
        return "{}, the limit is {}: new function above the limit; split it".format(head, limit)
    if finding.kind == "worse":
        return "{}, its baseline entry is {}: a listed function got worse".format(head, finding.reference)
    if finding.kind == "ceiling":
        return "{}, too high to compare".format(head)
    if finding.reference is None:
        return "{}, it has no baseline entry: baseline out of date".format(head)
    return "{}, its baseline entry is {}: baseline out of date".format(head, finding.reference)


def messages(context, plan, measured):
    """The finding lines and whether only an update is missing."""
    findings = judge(context, plan, measured)
    lines = _file_findings(context, plan)
    stale_only = all(f.kind == "stale" for f in findings)
    lines += [_describe(f, context.config.limit) for f in findings]
    lines += ["{}:{} exemption is not allowed: {}".format(e.path, e.line, e.text) for e in measured.exemptions]
    return lines, stale_only and not measured.exemptions and "is missing" not in " ".join(lines)


def check(context, options):
    started = context.services.clock()
    plan = plan_check(context, options.full, options.require_base, options.base)
    if plan.reason:
        context.out("complexity: full: {}".format(plan.reason))
    measured = _measure(context, plan)
    lines, only_update = messages(context, plan, measured)
    for line in lines:
        context.out("complexity: FAIL {}".format(line))
    if lines and only_update:
        context.out(UPDATE_HINT)
    result = "FAIL" if lines else "PASS"
    seconds = context.services.clock() - started
    context.out("complexity: {} ({}, {} files, {:.1f} s)".format(result, plan.mode, len(plan.paths), seconds))
    return 1 if lines else 0


def install(context, options):
    box = context.services.box
    for tool in TOOL_ORDER:
        context.out("{} {} at {}".format(tool, box.version(tool), box.install(tool)))
    return 0


def _parser():
    parser = argparse.ArgumentParser(prog="cli.py")
    commands = parser.add_subparsers(dest="command")
    checking = commands.add_parser("check")
    checking.add_argument("--full", action="store_true")
    checking.add_argument("--require-base", action="store_true")
    checking.add_argument("--base", default="origin/master")
    commands.add_parser("install")
    return parser


COMMANDS = {"check": check, "install": install}


def main(argv=None, env=None, out=print, root=None, services=None) -> int:
    env = os.environ if env is None else env
    root = FOLDER.parent.parent if root is None else root
    try:
        options = _parser().parse_args(argv)
        if options.command is None:
            raise InputError("usage: cli.py check|install")
        return COMMANDS[options.command](Context(env, out, root, services), options)
    except SystemExit as stop:
        return 0 if stop.code == 0 else 2
    except InputError as error:
        out("complexity: ERROR {}".format(error))
    except Exception as error:  # an unexpected failure is never a pass
        out("complexity: ERROR {}: {}".format(type(error).__name__, error))
    return 2


if __name__ == "__main__":
    sys.exit(main())

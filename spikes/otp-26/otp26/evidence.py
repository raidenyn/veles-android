"""The recorded logs, the summary computed from them, and the offline check of both."""

import hashlib
import json
import re

from otp26.lines import BadLine, parse, split_at_done
from otp26.timing import builds, recommend, summarise
from otp26.verdict import expected_vectors, judge_ble, judge_spake2, radio_outcome

LOGS = ("linux", "ble", "firmware-build", "qemu", "qemu-plain", "qemu-wall")
# Facts about the recording machine: `check` takes them from the summary as they are.
FACTS = ("host", "tools", "firmware")
_HOME = re.compile(r"(?<![\w>])/(home|Users)/")


def _verdict(verdict):
    return {"passed": verdict.passed, "problems": list(verdict.problems)}


def _measured(text):
    head, _ = split_at_done(text)
    try:
        events = parse(head)
    except BadLine:
        events = []
    return {"booted": any(e["event"] == "done" for e in events), **summarise(events)}


def _build_exits(text):
    try:
        return builds(text)
    except BadLine:
        return {}


def _last_line(text):
    return (text.strip().splitlines() or [""])[-1]


def _qemu(logs, expected):
    wall = _measured(logs["qemu-wall"])
    return {
        "verdict": _verdict(judge_spake2(logs["qemu"], "esp32s3", expected)),
        **_measured(logs["qemu"]),
        "radio": radio_outcome(logs["qemu"]),
        "plain_last_line": _last_line(logs["qemu-plain"]),
        "wall": {
            "verdict": _verdict(judge_spake2(logs["qemu-wall"], "esp32s3", expected)),
            "login_ns_median": wall["operations"].get("login", {}).get("median"),
        },
    }


def build_summary(logs, crypto, facts):
    expected = expected_vectors(crypto)
    summary = {
        **{name: facts.get(name) for name in FACTS},
        "logs": {name: hashlib.sha256(logs[name].encode()).hexdigest() for name in LOGS},
        "builds": _build_exits(logs["firmware-build"]),
        "linux": {"verdict": _verdict(judge_spake2(logs["linux"], "linux", expected))},
        "ble": {"verdict": _verdict(judge_ble(logs["ble"]))},
        "qemu": _qemu(logs, expected),
    }
    value, failed = recommend(summary)
    summary["recommendation"] = {"value": value, "failed_rules": failed}
    return summary


def record(folder, logs, crypto, facts):
    summary = build_summary(logs, crypto, facts)
    folder.mkdir(parents=True, exist_ok=True)
    for name in LOGS:
        (folder / f"{name}.log").write_text(logs[name], newline="")
    text = json.dumps(summary, indent=2, sort_keys=True) + "\n"
    (folder / "summary.json").write_text(text)


def _read(folder):
    names = [f"{name}.log" for name in LOGS] + ["summary.json"]
    texts, problems = {}, []
    for name in names:
        try:
            texts[name] = (folder / name).read_bytes().decode()
        except (OSError, UnicodeDecodeError):
            problems.append(f"{name} cannot be read")
    return texts, problems


def _differences(recorded, computed):
    keys = sorted(set(recorded) | set(computed))
    return [f"summary.json: {key!r} differs from the logs" for key in keys if recorded.get(key) != computed.get(key)]


def check(folder, crypto):
    """Judges the committed logs again; needs none of the tools."""
    texts, problems = _read(folder)
    problems += [f"{name} holds a home path" for name, text in texts.items() if _HOME.search(text)]
    if len(texts) <= len(LOGS):
        return problems
    try:
        recorded = json.loads(texts["summary.json"])
        logs = {name: texts[f"{name}.log"] for name in LOGS}
        # Through JSON, so that the computed summary has the types of the recorded one.
        computed = json.loads(json.dumps(build_summary(logs, crypto, recorded)))
    except (ValueError, AttributeError):
        return [*problems, "summary.json is not a summary"]
    return problems + _differences(recorded, computed)

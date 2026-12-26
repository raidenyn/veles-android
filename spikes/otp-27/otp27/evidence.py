"""The recorded logs, the summary computed from them, and the offline check of both."""

import hashlib
import json
import re

from otp27.reliability import figures, recommend
from otp27.trace import judge_run

LOGS = ("run", "link", "phone", "reliability")
# Facts about the recording machine: `check` takes them from the summary as they are.
FACTS = ("host", "tools", "apk")
_HOME = re.compile(r"(?<![\w>])/(home|Users)/")


class Leak(ValueError):
    """A log holds a value that must never be recorded."""


def build_summary(logs, facts):
    verdict = judge_run(logs["run"])
    found = figures(logs["reliability"])
    return {
        **{name: facts.get(name) for name in FACTS},
        "logs": {name: hashlib.sha256(logs[name].encode()).hexdigest() for name in LOGS},
        "verdict": {"passed": verdict.passed, "problems": list(verdict.problems)},
        "reliability": found,
        "recommendation": recommend(verdict.passed, found),
    }


def _holds(text, secret):
    # A code of digits would otherwise match inside a longer number, such as a time.
    if secret.isdigit():
        return re.search(rf"(?<![0-9a-f]){secret}(?![0-9a-f])", text) is not None
    return secret in text


def record(folder, logs, facts, secrets):
    for name in LOGS:
        if any(_holds(logs[name], secret) for secret in secrets if secret):
            raise Leak(f"{name}.log holds a secret of this run")
    summary = build_summary(logs, facts)
    folder.mkdir(parents=True, exist_ok=True)
    for name in LOGS:
        (folder / f"{name}.log").write_text(logs[name], newline="")
    (folder / "summary.json").write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n")


def _read(folder):
    texts, problems = {}, []
    for name in [f"{name}.log" for name in LOGS] + ["summary.json"]:
        try:
            texts[name] = (folder / name).read_bytes().decode()
        except (OSError, UnicodeDecodeError):
            problems.append(f"{name} cannot be read")
    return texts, problems


def _differences(recorded, computed):
    keys = sorted(set(recorded) | set(computed))
    return [f"summary.json: {key!r} differs from the logs" for key in keys if recorded.get(key) != computed.get(key)]


def check(folder):
    """Judges the committed logs again; needs none of the tools."""
    texts, problems = _read(folder)
    problems += [f"{name} holds a home path" for name, text in texts.items() if _HOME.search(text)]
    if len(texts) <= len(LOGS):
        return problems
    try:
        recorded = json.loads(texts["summary.json"])
        logs = {name: texts[f"{name}.log"] for name in LOGS}
        # Through JSON, so that the computed summary has the types of the recorded one.
        computed = json.loads(json.dumps(build_summary(logs, recorded)))
    except (ValueError, KeyError, TypeError, AttributeError):
        return [*problems, "summary.json or a log cannot be judged"]
    return problems + _differences(recorded, computed)

"""Kotlin scores, with detekt's metric called through its pinned jar (design D4)."""
import os
import tempfile
from pathlib import Path

import toolbox as tools
from baseline import Exemption, InputError, Result
from ratchet import Score

HELPER = Path(__file__).resolve().parent / "KotlinScores.java"
_JVM = ["-XX:TieredStopAtLevel=1", "-XX:+UseSerialGC"]


def _run_helper(folder, files, box, run, env):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".txt") as listing:
        listing.write("".join(path + "\n" for path in files))
        listing.flush()
        argv = [tools.java(env)] + _JVM + ["-cp", box.locate("detekt"), str(HELPER), str(folder), listing.name]
        code, out, err = run(argv)
    if code != 0:
        raise InputError("Kotlin helper failed with exit {}: {}".format(code, err.strip()[-2000:]))
    return out


def measure(folder, files, box, run, named, env=None):
    out = _run_helper(folder, files, box, run, os.environ if env is None else env)
    scores, exemptions, covered, errors = [], [], [], []
    for line in out.splitlines():
        kind, _, rest = line.partition("\t")
        fields = rest.split("\t")
        if kind == "FILE":
            covered.append(fields[0])
        elif kind == "FN":
            scores.append(Score(fields[0], fields[1], int(fields[2]), int(fields[3])))
        elif kind == "SUPPRESS":
            exemptions.append(Exemption(fields[0], int(fields[1]), fields[2]))
        elif kind == "ERROR":
            errors.append("{}:{}: {}".format(*fields[:3]))
        else:
            raise InputError("unknown line from the Kotlin helper: {!r}".format(line))
    if errors:
        raise InputError("Kotlin parse errors: {}".format("; ".join(errors[:5])))
    return Result(scores, exemptions, covered)

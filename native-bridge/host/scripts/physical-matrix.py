#!/usr/bin/env python3
"""The acceptance matrix of the production Native Messaging host. Standard library only.

    physical-matrix.py --list
    physical-matrix.py --check-matrix [--final]

It reads and never writes: no row status and no decision comes from a tool. `lifecycle-driver.py` runs the cases.

`--check-matrix` accepts a row only with its proof:

* `PASS`: committed runs under docs/evidence/native-bridge-acceptance/<frozen commit>/<platform>/<case>/, each validated again
  by `validate-evidence.py` with the anchor and case definitions stored there, plus a separate reviewer's record and what was
  not shown. A case with an abrupt end needs one relay run with PASS and one run without the relay with PARTIAL.
* `EXCEPTION`: the owner's words, their date, where they were said and what is not shown.
* `BLOCKED`, `NOT RUN` and `FAIL`: a reason. A `FAIL` row names its runs.

The decision stays `OPEN` until the owner's words and their date are recorded, and `ACCEPTED` allows no open row.
`--final` also demands that the case definitions and the bridge's sources of the checkout equal those of the frozen commit.
CI does not use it, so that later work on the bridge does not break the check.

Exit codes: 0 consistent, 1 inconsistent.
"""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import namedtuple
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOST_DIR = HERE.parent
REPO = HOST_DIR.parents[1]
CASES = HOST_DIR / "acceptance" / "cases.json"
MATRIX = HOST_DIR / "acceptance" / "matrix.json"
EVIDENCE = REPO / "docs" / "evidence" / "native-bridge-acceptance"
BRIDGE_SOURCES = tuple(f"native-bridge/host/{part}" for part in (
    "src", "vendor", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "acceptance/cases.json"))
OPEN_STATUSES = ("BLOCKED", "NOT RUN", "FAIL")
DECISIONS = ("OPEN", "ACCEPTED", "REJECTED")
PASS_KEYS = ("runs", "anchor", "cases", "adjudication", "not_shown")
EXCEPTION_KEYS = ("owner_words", "date", "where", "not_shown")
ABRUPT_PIPE_TAP = "relay_companion"

# `doc` is the matrix, `root` the evidence folder, `validator` the module of validate-evidence.py.
Matrix = namedtuple("Matrix", "doc root validator")


class Unproven(Exception):
    """One thing that a row claims and cannot show."""


def load_cases(path=CASES):
    return {c["id"]: c for c in json.loads(Path(path).read_text())["cases"]}


def _validator():
    """Load the sibling validator by path (isolated mode `-I` drops the script directory from sys.path)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("validate_evidence_for_matrix", HERE / "validate-evidence.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def check_matrix(cases_path=CASES, matrix_path=MATRIX, evidence_root=EVIDENCE, final=False, repo=REPO):
    """Problems of the matrix; an empty list means that every row has its proof."""
    cases = load_cases(cases_path)
    doc = json.loads(Path(matrix_path).read_text())
    rows = doc.get("rows", [])
    ids = [r.get("id") for r in rows]
    problems = []
    if set(ids) != set(cases):
        problems.append(f"matrix rows differ from cases: {sorted(set(map(str, ids)) ^ set(cases))}")
    problems += [f"{i}: listed twice" for i in sorted({str(i) for i in ids if ids.count(i) > 1})]
    if doc.get("synthetic") and Path(matrix_path).resolve() == Path(MATRIX).resolve():
        problems.append("the committed matrix may not be synthetic")
    matrix = Matrix(doc, Path(evidence_root).resolve(), _validator())
    for row in rows:
        if row.get("id") in cases:
            problems += row_problems(matrix, cases[row["id"]], row)
    problems += decision_problems(doc, rows)
    if final:
        commits = [doc.get("frozen_commit")] + [r["frozen_commit"] for r in rows if "frozen_commit" in r]
        for commit in dict.fromkeys(commits):
            problems += frozen_problems(commit, repo)
    return problems


def row_problems(matrix, case, row):
    status = row.get("status")
    check = {"PASS": _check_pass, "EXCEPTION": _check_exception, "FAIL": _check_fail,
             "BLOCKED": _check_reason, "NOT RUN": _check_reason}.get(status)
    if check is None:
        return [f"{row['id']}: unknown status {status!r}"]
    try:
        check(matrix, case, row)
    except Unproven as e:
        return [f"{row['id']}: {e}"]
    return []


def _require(condition, message):
    if not condition:
        raise Unproven(message)


def _check_reason(matrix, case, row):
    _require(isinstance(row.get("reason"), str) and row["reason"].strip(), f"{row['status']} needs a reason")


def _check_exception(matrix, case, row):
    for key in EXCEPTION_KEYS:
        _require(row.get(key), f"EXCEPTION needs {key}")


def _check_fail(matrix, case, row):
    _check_reason(matrix, case, row)
    _require(row.get("runs"), "FAIL names its runs")
    _check_runs(matrix, row)


def _check_pass(matrix, case, row):
    for key in PASS_KEYS:
        _require(key in row and (key == "not_shown" or row[key]), f"PASS needs {key}")
    _require(isinstance(row["not_shown"], list), "not_shown must be a list")
    for method in sorted({m["method"] for m in case.get("observation_methods", {}).values()}):
        _require(any(method in item for item in row["not_shown"]), f"not_shown must name the weaker method {method}")
    _require(_inside(matrix.root, row["adjudication"]).is_file(), "the adjudication record is missing")
    shown = {(run["launch"], run["verdict"]) for run in _check_runs(matrix, row)}
    needed = [("direct", "PASS")]
    if case.get("pipe_tap") == ABRUPT_PIPE_TAP:
        needed = [("relay", "PASS"), ("direct", "PARTIAL")]
    for launch, verdict in needed:
        _require((launch, verdict) in shown, f"PASS needs a {launch} run with {verdict}")


def _check_runs(matrix, row):
    for run in row["runs"]:
        _check_run(matrix, row, run)
    return row["runs"]


def _inside(root, relative):
    path = (root / str(relative)).resolve()
    _require(not Path(str(relative)).is_absolute() and ".." not in Path(str(relative)).parts and path.is_relative_to(root),
             f"{relative!r} is not a path inside the evidence folder")
    return path


def _read_json(path, what):
    try:
        return json.loads(path.read_bytes())
    except (OSError, ValueError):
        raise Unproven(f"{what} cannot be read") from None


def _check_run(matrix, row, run):
    """The stored record is the one the row names, belongs to the row, and still has the stated verdict."""
    folder = _inside(matrix.root, run.get("path"))
    manifest = _read_json(folder / "run.json", f"run.json of {run.get('path')}")
    _require(hashlib.sha256((folder / "run.json").read_bytes()).hexdigest() == run.get("run_sha256"),
             "run_sha256 differs from the stored run.json")
    _check_origin(matrix, row, folder, manifest)
    launch = "relay" if manifest.get("launch", {}).get("kind") == "relay" else "direct"
    _require(run.get("launch") == launch, f"the stated launch differs from the run's ({launch})")
    anchor = _read_json(_inside(matrix.root, row.get("anchor")), "the anchor")
    _require(anchor.get("source_revision") == _commit_of(matrix, row), "the anchor is not of the frozen commit")
    result = matrix.validator.validate_run(folder, _inside(matrix.root, row.get("cases")), anchor)
    _require(result.verdict == run.get("verdict"),
             f"the stated verdict {run.get('verdict')} differs from the validator's {result.verdict}: {result.defects[:3]}")


def _commit_of(matrix, row):
    """The frozen commit of the row's runs: its own when it was run again later (design D14), else the matrix's."""
    return row.get("frozen_commit", matrix.doc.get("frozen_commit"))


def _check_origin(matrix, row, folder, manifest):
    case_id = row["id"]
    commit = str(_commit_of(matrix, row))
    _require(manifest.get("case_id") == case_id, f"the run belongs to the case {manifest.get('case_id')!r}")
    _require(folder.parent == matrix.root / commit / case_id.split(".")[0] / case_id,
             "the run is not in the folder of the frozen commit and this case")
    marked = manifest.get("synthetic") or manifest.get("synthetic_validator_fixture")
    _require(matrix.doc.get("synthetic") or not marked, "a synthetic run proves nothing")


def decision_problems(doc, rows):
    decision = doc.get("decision")
    problems = []
    if decision not in DECISIONS:
        problems.append(f"decision must be one of {list(DECISIONS)}")
    if doc.get("physical_acceptance_complete") is not (decision == "ACCEPTED"):
        problems.append("physical_acceptance_complete must be true exactly when the decision is ACCEPTED")
    if decision != "OPEN":
        owner = doc.get("owner_decision") or {}
        problems += [f"owner_decision needs {key}" for key in ("words", "date") if not owner.get(key)]
    if decision == "ACCEPTED":
        problems += [f"ACCEPTED with the open row {r.get('id')}" for r in rows if r.get("status") in OPEN_STATUSES]
    return problems


def _git(repo, *args):
    return subprocess.run(["git", *args], cwd=repo, capture_output=True, text=True, timeout=60, check=True).stdout


def frozen_problems(commit, repo):
    if not (isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit)):
        return ["--final needs the frozen commit"]
    try:
        changed = _git(repo, "diff", "--name-only", commit, "--", *BRIDGE_SOURCES)
        changed += _git(repo, "ls-files", "--others", "--exclude-standard", "--", *BRIDGE_SOURCES)
    except (OSError, subprocess.SubprocessError):
        return [f"--final cannot compare with the frozen commit {commit}"]
    return [f"bridge sources or cases differ from the frozen commit: {name}" for name in changed.splitlines()]


def print_cases(path):
    for c in load_cases(path).values():
        print(f"{c['id']}\t{c['kind']}\t{c['description']}")
    return 0


def report_matrix(path, final):
    problems = check_matrix(path, final=final)
    for p in problems:
        print(p, file=sys.stderr)
    print("matrix consistent" if not problems else "matrix INCONSISTENT")
    return 0 if not problems else 1


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], allow_abbrev=False)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--check-matrix", action="store_true")
    ap.add_argument("--final", action="store_true", help="with --check-matrix: also compare with the frozen commit")
    ap.add_argument("--cases", default=str(CASES))
    args = ap.parse_args(argv)
    if args.list:
        return print_cases(args.cases)
    if args.check_matrix:
        return report_matrix(args.cases, args.final)
    ap.error("--list or --check-matrix is required")


if __name__ == "__main__":
    sys.exit(main())

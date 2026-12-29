"""Gate D evidence matrix validator (OTP-21), design D1.

`validate(matrix, findings, root)` checks `docs/gate-d/matrix.json` with the rules of
`evidence_matrix`, its Gate B decision, and `docs/gate-d/findings.json`: the outcome of each finding
of the review rounds. It only reads: it never writes a status or a decision.

Stdlib only; Python 3.8 compatible; run from the repository root with
``python3 docs/checks/check_gate_d_matrix.py`` and discovered by
``python3 -m unittest discover -s docs/checks``.
"""
from __future__ import annotations

import json
import os
import sys

import check_gate_b_matrix
import evidence_matrix
from evidence_matrix import COMMIT, Checker, check_decision, field_problems, text

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_MATRIX = os.path.join(ROOT, "docs", "gate-d", "matrix.json")
DEFAULT_FINDINGS = os.path.join(ROOT, "docs", "gate-d", "findings.json")
NEW_EVIDENCE = "docs/evidence/gate-d"
PLATFORMS = ("phone", "windows", "macos", "automated", "all")
TOP = ("decision", "decision_reference", "gate_b", "rows")

REVIEW_PARTS = ("protocol", "cryptography", "host", "installer", "privacy")
REVIEW_ROWS = tuple("D.review.%s" % part for part in REVIEW_PARTS)
REVIEW_FIELDS = ("commit", "reports", "reviewer")
REVIEW_STATUSES = ("NOT RUN", "FAIL", "REVIEWED")

ROUND_FIELDS = ("round", "commit", "part", "reviewer", "report")
FINDING_FIELDS = ("id", "severity", "part", "round", "summary", "outcome")
PROOF_FIELDS = {
    "open": (),
    "fixed": ("tests", "checked_in"),
    "rejected": ("reason", "checked_in"),
    "owner": ("words", "date", "recorded_in"),
}

_TOPICS = (
    ("benchmark", "Pairing benchmark on the minimum and median phone and browsers"),
    ("rebuild", "Independent rebuild of the installer inputs gives the same bytes"),
    ("abi", "Release native libraries and their ABIs"),
    ("csp", "Content security policy of the packaged extension"),
    ("permissions", "Permissions of the app and of the extension"),
    ("local-code", "No remote code"),
    ("network", "No network use"),
    ("sbom", "Software bill of materials of the shipped products"),
    ("licences", "Licences of the shipped products"),
    ("api-compatible", "The packaged extension works with a host that speaks a newer API too"),
    ("api-incompatible", "The packaged extension refuses a host without a common API"),
    ("store-texts", "Chrome Web Store texts"),
)
_CANDIDATE = (
    ("signature", "Signatures of the candidate packages"),
    ("correspondence", "Candidate packages correspond to the reviewed source"),
    ("hashes", "Hashes of the candidate files"),
    ("provenance", "Provenance of the candidate files"),
    ("web-store-id", "Chrome Web Store id of the candidate"),
    ("platforms", "Covered operating system versions and architectures"),
    ("accounts", "Standard, non-admin accounts"),
)
_STEPS = (
    ("install", "Installation"),
    ("repair", "Repair"),
    ("upgrade", "Upgrade"),
    ("rollback", "Rollback"),
    ("uninstall", "Uninstallation"),
    ("authorization", "System prompts and refusals"),
    ("hygiene", "No extra window or endpoint, nothing left after exit, recovery"),
)
_SYSTEMS = (("windows", "Windows"), ("macos", "macOS"))
_TRUST = (
    ("notarization", "Apple notarization"),
    ("stapling", "Stapled notarization ticket"),
    ("public-trust", "Publicly trusted signatures"),
)


def _rows():
    rows = {"D.review.%s" % part: "Second review of the %s part" % part for part in REVIEW_PARTS}
    rows["D.review.independence"] = "Independence of the reviewers"
    rows.update(("D.%s" % name, case) for name, case in _TOPICS)
    rows.update(("D.candidate.%s" % name, case) for name, case in _CANDIDATE)
    for system, label in _SYSTEMS:
        rows.update(("D.candidate.%s.%s" % (system, step), "%s on %s" % (case, label)) for step, case in _STEPS)
    rows.update(("D.trust.%s" % name, case) for name, case in _TRUST)
    rows["D.gate-c"] = "Gate C"
    rows["D.multi-peer"] = "Several phones and computers"
    rows.update(("B.%s" % name, name) for name in sorted(check_gate_b_matrix.required_row_ids()))
    return rows


REQUIRED_ROWS = _rows()
SPEC = evidence_matrix.Spec(
    "Gate D",
    REQUIRED_ROWS,
    PLATFORMS,
    NEW_EVIDENCE,
    {"REVIEWED": REVIEW_FIELDS},
    {(row_id, "FAIL"): REVIEW_FIELDS for row_id in REVIEW_ROWS},
)


def _review_row_problems(rows):
    problems = []
    for row in rows:
        row_id, status = str(row.get("id")), row.get("status")
        if row_id not in REVIEW_ROWS and status == "REVIEWED":
            problems.append("%s: REVIEWED belongs to a review row" % row_id)
        elif row_id in REVIEW_ROWS and status not in REVIEW_STATUSES:
            problems.append("%s: a review row cannot be %s" % (row_id, status))
    return problems


def _gate_b(checker, matrix):
    gate_b = matrix["gate_b"]
    if not isinstance(gate_b, dict):
        checker.problems.append("gate_b must be an object")
        return
    found = field_problems("gate_b", gate_b, ("decision", "decision_reference"))
    if found:
        checker.problems.extend(found)
        return
    rows = [row for row in matrix["rows"] if str(row.get("id")).startswith("B.")]
    check_decision(checker, "gate_b", gate_b["decision"], gate_b["decision_reference"], rows)
    if matrix["decision"] == "ACCEPTED" and gate_b["decision"] != "ACCEPTED":
        checker.problems.append("ACCEPTED needs an accepted Gate B")


def _number(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 1


def _round(checker, entry):
    """Check one round; return its (number, part) when both can be used."""
    found = field_problems("round", entry, ROUND_FIELDS)
    if found:
        checker.problems.extend(found)
        return None
    label = "round %s %s" % (entry["round"], entry["part"])
    if not _number(entry["round"]) or entry["part"] not in REVIEW_PARTS:
        checker.problems.append("%s: unknown round or part" % label)
        return None
    if not text(entry["commit"]) or not COMMIT.fullmatch(entry["commit"]):
        checker.problems.append("%s: commit is not a commit id" % label)
    if not text(entry["reviewer"]):
        checker.problems.append("%s: reviewer is empty" % label)
    checker.cited(label, entry["report"])
    return (entry["round"], entry["part"])


def _filled(value):
    if isinstance(value, list):
        return bool(value)
    return text(value)


def _checked_in(finding, rounds):
    later = finding.get("checked_in")
    return _number(later) and later > finding["round"] and (later, finding["part"]) in rounds


def _proof(checker, label, finding, rounds):
    outcome = finding["outcome"]
    if outcome == "owner":
        checker.quote(label, {name: finding[name] for name in PROOF_FIELDS[outcome] if name in finding})
        return
    for name in PROOF_FIELDS[outcome]:
        if name == "checked_in":
            if not _checked_in(finding, rounds):
                checker.problems.append("%s: checked_in names no later round" % label)
        elif not _filled(finding.get(name)):
            checker.problems.append("%s: %s needs %s" % (label, outcome, name))
    tests = finding.get("tests")
    if isinstance(tests, list):
        for path in tests:
            checker.cited(label, path)


def _finding_shape(finding):
    label = str(finding.get("id"))
    outcome = finding.get("outcome")
    if not isinstance(outcome, str) or outcome not in PROOF_FIELDS:
        return ["%s: unknown outcome %s" % (label, outcome)]
    found = ["%s: missing field %s" % (label, name) for name in FINDING_FIELDS if name not in finding]
    allowed = FINDING_FIELDS + PROOF_FIELDS[outcome]
    found.extend("%s: unknown field %s" % (label, name) for name in finding if name not in allowed)
    return found


def _finding(checker, finding, rounds, statuses):
    label = str(finding.get("id"))
    found = _finding_shape(finding)
    if found:
        checker.problems.extend(found)
        return
    part = finding["part"]
    if (finding["round"], part) not in rounds:
        checker.problems.append("%s: no round %s of part %s" % (label, finding["round"], part))
        return
    if finding["outcome"] == "open" and statuses.get("D.review.%s" % part) not in ("NOT RUN", "FAIL"):
        checker.problems.append("%s: open beside a finished review of %s" % (label, part))
    _proof(checker, label, finding, rounds)


def _objects(value):
    return isinstance(value, list) and all(isinstance(entry, dict) for entry in value)


def _findings(checker, findings, statuses):
    if not isinstance(findings, dict) or set(findings) != {"rounds", "findings"}:
        checker.problems.append("findings file: needs rounds and findings")
        return
    if not _objects(findings["rounds"]) or not _objects(findings["findings"]):
        checker.problems.append("findings file: rounds and findings must be lists of objects")
        return
    rounds = {_round(checker, entry) for entry in findings["rounds"]} - {None}
    ids = [str(finding.get("id")) for finding in findings["findings"]]
    checker.problems.extend("finding %s is there more than once" % name for name in sorted(set(ids)) if ids.count(name) > 1)
    for finding in findings["findings"]:
        _finding(checker, finding, rounds, statuses)


def validate(matrix, findings, root):
    """Every problem of the matrix and the findings; empty means valid."""
    problems = evidence_matrix.validate(matrix, root, SPEC, TOP)
    rows = matrix.get("rows")
    if "gate_b" not in matrix or "decision" not in matrix or not _objects(rows):
        return problems
    checker = Checker(root, set(), SPEC)
    checker.problems.extend(_review_row_problems(rows))
    _gate_b(checker, matrix)
    _findings(checker, findings, {str(row.get("id")): row.get("status") for row in rows})
    return problems + checker.problems


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    path = arguments[0] if arguments else DEFAULT_MATRIX
    findings_path = arguments[1] if len(arguments) > 1 else DEFAULT_FINDINGS

    def check(matrix, root):
        with open(findings_path, encoding="utf-8") as handle:
            return validate(matrix, json.load(handle), root)

    return evidence_matrix.run(path, ROOT, SPEC, check)


if __name__ == "__main__":
    sys.exit(main())

"""Shared validator of the evidence matrices of the release gates.

A `Spec` names what one gate requires: its rows, platforms, evidence folder and the statuses that
only it knows. `validate(matrix, root, spec)` checks a matrix against it: the required rows, the
proof that each status needs, the existence and checksums of cited evidence, the privacy of the
spec's evidence folder and the rules of the decision. It only reads: it never writes a status or a
decision.

Stdlib only; Python 3.8 compatible.
"""
from __future__ import annotations

import collections
import hashlib
import json
import os
import re

CHECKED_EVIDENCE = "docs/evidence/"

DECISIONS = ("OPEN", "ACCEPTED", "REJECTED")
STATUSES = ("NOT RUN", "PASS", "FAIL", "REUSED", "AUTOMATED", "EXCEPTION")
ROW_TEXT = ("id", "area", "platform", "case", "claim", "status", "not_shown")
VERDICT_FIELDS = ("commit", "paths", "identities", "clock", "time", "adjudication")
EVIDENCE_FIELDS = {
    "NOT RUN": ("reason",),
    "PASS": VERDICT_FIELDS,
    "FAIL": VERDICT_FIELDS,
    "REUSED": ("paths", "commit"),
    "AUTOMATED": ("tests", "ci_job"),
    "EXCEPTION": ("words", "date", "recorded_in"),
}
OPTIONAL_FIELDS = {"PASS": ("simulated",), "FAIL": ("simulated",), "REUSED": ("unchanged", "covered_by")}
LIST_FIELDS = ("paths", "tests", "reports")
IDENTITIES = ("app", "extension", "host", "os", "chrome", "adapter")
QUOTE_FIELDS = EVIDENCE_FIELDS["EXCEPTION"]
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
COMMIT = re.compile(r"[0-9a-f]{7,40}")
ADDRESS = re.compile(
    r"(?<![0-9a-f])(?<![0-9a-f]{2}[:-])[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![0-9a-f])(?![:-][0-9a-f]{2})",
    re.IGNORECASE,
)


_SPEC_FIELDS = (
    "name",
    "required_rows",  # row id -> case text
    "platforms",
    "evidence_folder",  # searched for Bluetooth addresses
    "extra",  # status -> required evidence fields; never changed
    "overrides",  # (row id, status) -> required evidence fields; never changed
    "whole_answers",  # the owner's words must be a whole answer in a section of their date
)


class Spec(collections.namedtuple("Spec", _SPEC_FIELDS, defaults=({}, {}, False))):
    """What one gate requires."""

    __slots__ = ()

    def statuses(self):
        return STATUSES + tuple(self.extra)

    def fields(self, row_id, status):
        default = self.extra.get(status, EVIDENCE_FIELDS.get(status))
        return self.overrides.get((row_id, status), default)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def field_problems(label, found, required, optional=()):
    problems = ["%s: missing field %s" % (label, name) for name in required if name not in found]
    problems.extend("%s: unknown field %s" % (label, name) for name in found if name not in required + optional)
    return problems


def inside(path):
    """A repository-relative path without a way out."""
    if not text(path) or path.startswith("/") or "\\" in path:
        return False
    return not {"", ".", ".."} & set(path.rstrip("/").split("/"))


def local(root, path):
    return os.path.join(root, *path.rstrip("/").split("/"))


def _sums_folder(root, path):
    """The nearest folder of `path` under the evidence that has a checksum file, or None."""
    folder = path.rstrip("/")
    while folder.startswith(CHECKED_EVIDENCE):
        if os.path.isfile(local(root, folder + "/SHA256SUMS")):
            return folder
        folder = folder.rsplit("/", 1)[0]
    return None


def _digest(path):
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def _whole_answer(content, words, date):
    """A section holds the date and an `Answer…: "words"` line with nothing but these words."""
    line = re.compile(r'^Answer[^:\n]*: "%s"$' % re.escape(words), re.MULTILINE)
    return any("Date: %s" % date in section and line.search(section) for section in re.split(r"^## ", content, flags=re.MULTILINE))


def _listed(root, folder):
    """The names of the checksum file of `folder`, and what does not match them."""
    names, problems = set(), []
    with open(local(root, folder + "/SHA256SUMS"), encoding="utf-8") as handle:
        entries = [line.rstrip("\n").split(None, 1) for line in handle if line.strip() and not line.startswith("#")]
    for digest, name in entries:
        name = name.lstrip("*")
        name = name[2:] if name.startswith("./") else name
        names.add(name)
        target = local(root, folder + "/" + name)
        if not os.path.isfile(target) or _digest(target) != digest:
            problems.append("%s/%s does not match SHA256SUMS" % (folder, name))
    return names, problems


class Checker:
    def __init__(self, root, ids, spec):
        self.root = root
        self.ids = ids
        self.spec = spec
        self.sums = {}
        self.problems = []

    def cited(self, label, path):
        """`path` must exist, and evidence must be covered by a matching checksum file."""
        if not inside(path) or not os.path.exists(local(self.root, path)):
            self.problems.append("%s: no such repository file: %s" % (label, path))
        elif path.startswith(CHECKED_EVIDENCE):
            self.checksum(label, path)

    def checksum(self, label, path):
        folder = _sums_folder(self.root, path)
        if folder is None:
            self.problems.append("%s: no SHA256SUMS covers %s" % (label, path))
            return
        if folder not in self.sums:
            self.sums[folder], found = _listed(self.root, folder)
            self.problems.extend(found)
        name = path[len(folder) + 1:]
        if os.path.isfile(local(self.root, path)) and name not in self.sums[folder]:
            self.problems.append("%s: not listed in %s/SHA256SUMS: %s" % (label, folder, path))

    def quote(self, label, reference):
        """The owner's words, their date and the file that records them."""
        problems = field_problems(label, reference, QUOTE_FIELDS)
        if problems:
            self.problems.extend(problems)
            return
        words, date, record = (reference[name] for name in QUOTE_FIELDS)
        if not text(words) or not text(date) or not DATE.fullmatch(date):
            self.problems.append("%s: needs the owner's words and their date" % label)
        elif not inside(record) or not os.path.isfile(local(self.root, record)):
            self.problems.append("%s: no such repository file: %s" % (label, record))
        else:
            self.recorded(label, words, date, record)

    def recorded(self, label, words, date, record):
        with open(local(self.root, record), encoding="utf-8") as handle:
            content = handle.read()
        if not self.spec.whole_answers:
            if words not in content:
                self.problems.append("%s: the words are not in %s" % (label, record))
        elif not _whole_answer(content, words, date):
            self.problems.append("%s: %s has no answer with these whole words in a section of this date" % (label, record))

    def value(self, label, name, value):
        """One evidence field, by its name."""
        if name in LIST_FIELDS:
            if not isinstance(value, list) or not value:
                self.problems.append("%s: %s must be a list" % (label, name))
                return
            for path in value:
                self.cited(label, path)
        elif name == "identities":
            self.identities(label, value)
        elif name == "adjudication":
            self.cited(label, value)
        elif name == "commit":
            if not text(value) or not COMMIT.fullmatch(value):
                self.problems.append("%s: commit is not a commit id" % label)
        elif name != "simulated" and not text(value):
            self.problems.append("%s: %s is empty" % (label, name))

    def identities(self, label, value):
        found = value if isinstance(value, dict) else {}
        missing = [name for name in IDENTITIES if not text(found.get(name))]
        if missing:
            self.problems.append("%s: identities lack %s" % (label, ", ".join(missing)))

    def reused(self, label, row_id, evidence):
        if ("unchanged" in evidence) == ("covered_by" in evidence):
            self.problems.append("%s: needs either unchanged or covered_by" % label)
        elif "covered_by" in evidence and (evidence["covered_by"] == row_id or evidence["covered_by"] not in self.ids):
            self.problems.append("%s: covered_by names no other row" % label)

    def evidence(self, label, row_id, status, evidence):
        if not isinstance(evidence, dict):
            self.problems.append("%s: evidence must be an object" % label)
            return
        required = self.spec.fields(row_id, status)
        found = field_problems(label, evidence, required, OPTIONAL_FIELDS.get(status, ()))
        if found:
            self.problems.extend(found)
            return
        if status == "EXCEPTION":
            self.quote(label, evidence)
            return
        for name, value in evidence.items():
            if name != "covered_by":
                self.value(label, name, value)
        if status == "REUSED":
            self.reused(label, row_id, evidence)
        if status == "PASS" and evidence.get("simulated"):
            self.problems.append("%s: a simulated result is no PASS" % label)

    def row(self, row):
        label = str(row.get("id"))
        found = field_problems(label, row, ROW_TEXT + ("evidence",))
        found.extend("%s: %s is empty" % (label, name) for name in ROW_TEXT if name in row and not text(row[name]))
        if not found:
            found = self.vocabulary(label, row)
        if found:
            self.problems.extend(found)
            return
        self.evidence(label, row["id"], row["status"], row["evidence"])

    def vocabulary(self, label, row):
        found = []
        if row["status"] not in self.spec.statuses():
            found.append("%s: unknown status %s" % (label, row["status"]))
        if row["platform"] not in self.spec.platforms:
            found.append("%s: unknown platform %s" % (label, row["platform"]))
        if self.spec.required_rows.get(row["id"], row["case"]) != row["case"]:
            found.append("%s: the case differs from the required case" % label)
        return found


def check_decision(checker, label, decision, reference, rows):
    """The rules of one decision. `label` names a second decision of the matrix, else it is empty."""
    suffix = " (%s)" % label if label else ""
    name = "%s.decision_reference" % label if label else "decision_reference"
    if decision not in DECISIONS:
        checker.problems.append("unknown decision: %s%s" % (decision, suffix))
    elif decision == "OPEN":
        if reference is not None:
            checker.problems.append("%s belongs to a decision; this one is OPEN" % name)
    elif not isinstance(reference, dict):
        checker.problems.append("%s must quote the owner" % name)
    else:
        checker.quote(name, reference)
    unfinished = [str(row.get("id")) for row in rows if row.get("status") in ("NOT RUN", "FAIL")]
    if decision == "ACCEPTED" and unfinished:
        checker.problems.append("ACCEPTED with rows that did not pass: %s%s" % (", ".join(unfinished), suffix))


def _address_problems(root, evidence_folder):
    problems = []
    for folder, _, names in os.walk(local(root, evidence_folder)):
        for name in sorted(names):
            path = os.path.join(folder, name)
            with open(path, "rb") as handle:
                data = handle.read()
            if b"\0" not in data and ADDRESS.search(data.decode("utf-8", "replace")):
                problems.append("a Bluetooth address is in %s" % os.path.relpath(path, root))
    return problems


def validate(matrix, root, spec, top=("decision", "decision_reference", "rows")):
    """Every problem of the matrix; empty means valid. `top` names the fields of the matrix."""
    found = field_problems("matrix", matrix, top)
    rows = matrix.get("rows")
    if found or not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return found or ["rows must be a list of objects"]
    ids = [str(row.get("id")) for row in rows]
    checker = Checker(root, set(ids), spec)
    checker.problems.extend("missing required row: %s" % name for name in spec.required_rows if name not in ids)
    checker.problems.extend("row %s is there more than once" % name for name in sorted(set(ids)) if ids.count(name) > 1)
    for row in rows:
        checker.row(row)
    check_decision(checker, "", matrix["decision"], matrix["decision_reference"], rows)
    return checker.problems + _address_problems(root, spec.evidence_folder)


def _summary(matrix, spec):
    statuses = spec.statuses()
    counts = {status: sum(row["status"] == status for row in matrix["rows"]) for status in statuses}
    gate_b = ", Gate B %s" % matrix["gate_b"]["decision"] if "gate_b" in matrix else ""
    listed = ", ".join("%d %s" % (counts[status], status) for status in statuses)
    return "%s matrix: valid, decision %s%s (%s)" % (spec.name, matrix["decision"], gate_b, listed)


def run(path, root, spec, validate_fn):
    """Check the matrix file and print the result; 1 when it has a problem."""
    try:
        with open(path, encoding="utf-8") as handle:
            matrix = json.load(handle)
        problems = validate_fn(matrix, root) if isinstance(matrix, dict) else ["the matrix must be an object"]
    except (OSError, ValueError) as error:
        problems = ["cannot read the matrix: %s" % type(error).__name__]
    for problem in problems:
        print("error %s" % problem)
    if not problems:
        print(_summary(matrix, spec))
    return 1 if problems else 0

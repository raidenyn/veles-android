"""Gate C evidence matrix validator (OTP-20), design D11.

`validate(matrix, root)` checks `docs/gate-c/matrix.json` against the required rows, the proof that
each status needs, the existence and checksums of cited evidence, the privacy of the new evidence
folder and the rules of the decision. It only reads: it never writes a status or the decision.

Stdlib only; Python 3.8 compatible; run from the repository root with
``python3 docs/checks/check_gate_c_matrix.py`` and discovered by
``python3 -m unittest discover -s docs/checks``.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_MATRIX = os.path.join(ROOT, "docs", "gate-c", "matrix.json")
CHECKED_EVIDENCE = "docs/evidence/"
NEW_EVIDENCE = "docs/evidence/gate-c"

DECISIONS = ("OPEN", "ACCEPTED", "REJECTED")
STATUSES = ("NOT RUN", "PASS", "FAIL", "REUSED", "AUTOMATED", "EXCEPTION")
PLATFORMS = ("phone", "windows", "macos", "automated", "all")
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
LIST_FIELDS = ("paths", "tests")
IDENTITIES = ("app", "extension", "host", "os", "chrome", "adapter")
QUOTE_FIELDS = EVIDENCE_FIELDS["EXCEPTION"]
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
COMMIT = re.compile(r"[0-9a-f]{7,40}")
ADDRESS = re.compile(
    r"(?<![0-9a-f])(?<![0-9a-f]{2}[:-])[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![0-9a-f])(?![:-][0-9a-f]{2})",
    re.IGNORECASE,
)


def _rows(prefix, cases):
    return {"%s.%s" % (prefix, name): text for name, text in cases}


_PHONE = (
    ("locked-default-policy", "20 minutes locked under the default policy: blocked, unlocked, retrieved, expired"),
    ("permission-revoked-in-session", "Bluetooth permission revoked during a protected session"),
    ("process-ended-in-session", "App process ended during a protected session"),
    ("force-stop", "App force stopped"),
    ("task-removed", "App task removed"),
    ("bluetooth-off-in-pull", "Bluetooth off and on during a pull"),
    ("bluetooth-off-in-push", "Bluetooth off and on during a push"),
    ("stop-during-start", "Sharing stopped while it starts"),
    ("restoration", "Service restored by the system after a kill"),
    ("ninth-client", "Ninth client connects"),
    ("key-loss", "Identity key lost"),
    ("damaged-trust-store", "Trust store damaged"),
    ("revoked-peer", "Revoked computer connects again"),
    ("reboot", "Phone restarted"),
    ("notifications-blocked", "Notifications of Veles blocked"),
    ("local-otp-with-sharing-failed", "Local code while sharing has failed"),
    ("two-computers-one-fails", "Two computers, one link fails"),
    ("log", "Phone log holds no code, name or pairing code"),
    ("app-data", "App data holds no code, name or pairing code"),
    ("backup", "Backup holds no excluded setting"),
)
_COMPUTER = (
    ("bluetooth-off-scanning", "Bluetooth off and on while scanning"),
    ("bluetooth-off-connected", "Bluetooth off and on while connected"),
    ("adapter-unavailable", "No Bluetooth adapter"),
    ("service-held", "Phone service held by another program"),
    ("port-closed", "Native port closed with a request open"),
    ("truncated-input", "Input to the bridge ends inside a message"),
    ("page-ended", "Connector page closed"),
    ("worker-restarted", "Extension service worker restarted"),
    ("browser-ended", "Browser closed"),
    ("bridge-ended", "Bridge process ended"),
    ("bridge-removed", "Bridge removed while connected"),
    ("bridge-replaced", "Bridge replaced while connected"),
    ("connect-to-absent-phone", "Connect to a phone that stopped sharing after it was found"),
    ("stale-address", "Remembered address is stale"),
    ("ambiguous-address", "Remembered address matches more than one phone"),
    ("damaged-trust-store", "Stored trust record of the extension damaged"),
    ("last-output-byte", "Last output byte and pipe closure of the bridge"),
    ("no-expired-code-after-restart", "No expired code is shown after a restart"),
    ("pull-push-reconnect", "Pair, pull, push, disconnect and reconnect"),
    ("manual-copy", "Manual copy"),
    ("automatic-copy", "Automatic copy"),
    ("copy-fails-visibly", "A failed copy is visible"),
    ("regression-pass", "One regression pass"),
    ("two-phones-one-fails", "Two phones, one fails"),
    ("bridge-output", "Bridge output holds no code, name or pairing code"),
    ("page-and-worker-console", "Page and worker consoles hold no code, name or pairing code"),
    ("browser-storage", "Browser storage holds no code, name or pairing code"),
)
_AUTOMATED = (
    ("clipboard-fails", "Clipboard throws on the phone"),
    ("sync-storage", "Nothing sensitive in synced browser storage"),
    ("content-scripts", "No content script reads pages"),
    ("release-files", "Release files hold no debug hook"),
    ("answer-at-time-limit", "Bridge answers at its time limit"),
    ("buffer-expiry-deduplication", "Buffered events expire and are not doubled"),
    ("delivery-policies", "Delivery policies decide what leaves the phone"),
    ("incomplete-record-deletion", "An incomplete trust record is deleted"),
    ("campaign-phone", "Hostile input campaign, phone"),
    ("campaign-extension", "Hostile input campaign, extension"),
    ("campaign-host", "Hostile input campaign, bridge"),
    ("campaign-crypto-core", "Hostile input campaign, crypto core"),
    ("limits", "Each component keeps the protocol limits"),
    ("malformed-examples", "Shared malformed examples are refused by each product"),
    ("replay-reorder-counter", "Replayed, reordered and boundary counters"),
    ("queue-pressure", "Full queues drop or refuse, never grow"),
    ("key-erasure-in-time", "Keys are gone 1 s after a link loss"),
    ("revoke-in-window", "Revocation during an open window"),
    ("harness-follow-ups", "Follow-ups of the feasibility harness"),
)
_TAKEN_OVER = (
    ("120-receiver-export", "OTP-06 review M1: receiver not exported, teardown on Bluetooth off"),
    ("120-ingress-erasure", "OTP-06 review M2: waiting copies are erased"),
    ("120-late-advertising", "OTP-06 review M5: late advertising success after close"),
    ("120-concurrency", "OTP-06 review M6: two computers at once on real hardware"),
    ("120-release-permissions", "OTP-06 review M7: exact release permissions"),
    ("120-synthetic-boundary", "OTP-06 review M8: transport dependency boundary"),
    ("120-central-interop", "OTP-06 review: native central interop"),
    ("120-lifecycle-radio", "OTP-06 review: lifecycle and radio cases on hardware"),
    ("127-signing-identity", "Connector ledger 1.4: stable test signing identity"),
    ("127-host-errors", "Connector ledger 2.1: missing or incompatible bridge"),
    ("127-no-work-before-negotiation", "Connector ledger 2.3: no Bluetooth work before negotiation, no replay"),
    ("127-cleanup-bounds", "Connector ledger 3.2: completion, cleanup and link release"),
    ("127-port-closed-outcome", "Connector ledger 3.4: port_closed is not a bridge acknowledgement"),
    ("127-finite-retries", "Connector ledger 4.1: finite retries after an unexpected loss"),
    ("127-independent-recovery", "Connector ledger 4.3: one failure does not stop another recovery"),
    ("127-suppressed-recovery", "Connector ledger 4.4: disconnect and shutdown suppress recovery"),
    ("127-late-events", "Connector ledger 5.1: late events of an old port change nothing"),
    ("127-real-port-evidence", "Connector ledger 5.2: evidence at the real port"),
    ("127-toolbar-owner", "Connector ledger 6.1: toolbar clicks keep one owner"),
    ("127-worker-click", "Connector ledger 6.2: the click reaches the service worker"),
    ("127-duplicate-page", "Connector ledger F1: a duplicate page finds the owner"),
    ("127-envelope-audit", "Connector ledger F2: audit of posted envelopes"),
    ("127-ledger", "Connector ledger E1: per-platform ledger and regressions"),
    ("127-bound-verdicts", "Connector ledger E2: verdicts bound to sources"),
    ("127-kept-attempts", "Connector ledger E3: failed attempts kept"),
    ("127-adjudication", "Connector ledger E4: independent adjudication"),
    ("127-reconciliation", "Connector ledger E5: tasks and documents reconciled"),
    ("101-multi-peer-isolation", "Multi-peer isolation under faults and revocation"),
    ("callback-duplicate", "Duplicate connection callback (M3, controlled)"),
    ("callback-order", "Subscription before MTU (M4, controlled)"),
)


def _required():
    rows = _rows("P", _PHONE)
    for platform in ("W", "M"):
        rows.update(_rows(platform, _COMPUTER))
    rows["M.bluetooth-permission-denied"] = "Bluetooth permission of the bridge denied"
    rows.update(_rows("A", _AUTOMATED))
    rows.update(_rows("T", _TAKEN_OVER))
    return rows


REQUIRED_ROWS = _required()


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _field_problems(label, found, required, optional=()):
    problems = ["%s: missing field %s" % (label, name) for name in required if name not in found]
    problems.extend("%s: unknown field %s" % (label, name) for name in found if name not in required + optional)
    return problems


def _inside(path):
    """A repository-relative path without a way out."""
    if not _text(path) or path.startswith("/") or "\\" in path:
        return False
    return not {"", ".", ".."} & set(path.rstrip("/").split("/"))


def _local(root, path):
    return os.path.join(root, *path.rstrip("/").split("/"))


def _sums_folder(root, path):
    """The nearest folder of `path` under the evidence that has a checksum file, or None."""
    folder = path.rstrip("/")
    while folder.startswith(CHECKED_EVIDENCE):
        if os.path.isfile(_local(root, folder + "/SHA256SUMS")):
            return folder
        folder = folder.rsplit("/", 1)[0]
    return None


def _digest(path):
    with open(path, "rb") as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def _listed(root, folder):
    """The names of the checksum file of `folder`, and what does not match them."""
    names, problems = set(), []
    with open(_local(root, folder + "/SHA256SUMS"), encoding="utf-8") as handle:
        entries = [line.rstrip("\n").split(None, 1) for line in handle if line.strip() and not line.startswith("#")]
    for digest, name in entries:
        name = name.lstrip("*")
        name = name[2:] if name.startswith("./") else name
        names.add(name)
        target = _local(root, folder + "/" + name)
        if not os.path.isfile(target) or _digest(target) != digest:
            problems.append("%s/%s does not match SHA256SUMS" % (folder, name))
    return names, problems


class _Checker:
    def __init__(self, root, ids):
        self.root = root
        self.ids = ids
        self.sums = {}
        self.problems = []

    def cited(self, label, path):
        """`path` must exist, and evidence must be covered by a matching checksum file."""
        if not _inside(path) or not os.path.exists(_local(self.root, path)):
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
        if os.path.isfile(_local(self.root, path)) and name not in self.sums[folder]:
            self.problems.append("%s: not listed in %s/SHA256SUMS: %s" % (label, folder, path))

    def quote(self, label, reference):
        """The owner's words, their date and the file that records them."""
        problems = _field_problems(label, reference, QUOTE_FIELDS)
        if problems:
            self.problems.extend(problems)
            return
        words, date, record = (reference[name] for name in QUOTE_FIELDS)
        if not _text(words) or not _text(date) or not DATE.fullmatch(date):
            self.problems.append("%s: needs the owner's words and their date" % label)
        elif not _inside(record) or not os.path.isfile(_local(self.root, record)):
            self.problems.append("%s: no such repository file: %s" % (label, record))
        else:
            with open(_local(self.root, record), encoding="utf-8") as handle:
                if words not in handle.read():
                    self.problems.append("%s: the words are not in %s" % (label, record))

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
            if not _text(value) or not COMMIT.fullmatch(value):
                self.problems.append("%s: commit is not a commit id" % label)
        elif name != "simulated" and not _text(value):
            self.problems.append("%s: %s is empty" % (label, name))

    def identities(self, label, value):
        found = value if isinstance(value, dict) else {}
        missing = [name for name in IDENTITIES if not _text(found.get(name))]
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
        required = EVIDENCE_FIELDS[status]
        found = _field_problems(label, evidence, required, OPTIONAL_FIELDS.get(status, ()))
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
        found = _field_problems(label, row, ROW_TEXT + ("evidence",))
        found.extend("%s: %s is empty" % (label, name) for name in ROW_TEXT if name in row and not _text(row[name]))
        if not found:
            found = self.vocabulary(label, row)
        if found:
            self.problems.extend(found)
            return
        self.evidence(label, row["id"], row["status"], row["evidence"])

    def vocabulary(self, label, row):
        found = []
        if row["status"] not in STATUSES:
            found.append("%s: unknown status %s" % (label, row["status"]))
        if row["platform"] not in PLATFORMS:
            found.append("%s: unknown platform %s" % (label, row["platform"]))
        if REQUIRED_ROWS.get(row["id"], row["case"]) != row["case"]:
            found.append("%s: the case differs from the required case" % label)
        return found

    def decision(self, matrix, rows):
        decision, reference = matrix["decision"], matrix["decision_reference"]
        if decision not in DECISIONS:
            self.problems.append("unknown decision: %s" % decision)
        elif decision == "OPEN":
            if reference is not None:
                self.problems.append("decision_reference belongs to a decision; this one is OPEN")
        elif not isinstance(reference, dict):
            self.problems.append("decision_reference must quote the owner")
        else:
            self.quote("decision_reference", reference)
        unfinished = [str(row.get("id")) for row in rows if row.get("status") in ("NOT RUN", "FAIL")]
        if decision == "ACCEPTED" and unfinished:
            self.problems.append("ACCEPTED with rows that did not pass: %s" % ", ".join(unfinished))


def _address_problems(root):
    problems = []
    for folder, _, names in os.walk(_local(root, NEW_EVIDENCE)):
        for name in sorted(names):
            path = os.path.join(folder, name)
            with open(path, "rb") as handle:
                data = handle.read()
            if b"\0" not in data and ADDRESS.search(data.decode("utf-8", "replace")):
                problems.append("a Bluetooth address is in %s" % os.path.relpath(path, root))
    return problems


def validate(matrix, root):
    """Every problem of the matrix; empty means valid."""
    top = ("decision", "decision_reference", "rows")
    found = _field_problems("matrix", matrix, top)
    rows = matrix.get("rows")
    if found or not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return found or ["rows must be a list of objects"]
    ids = [str(row.get("id")) for row in rows]
    checker = _Checker(root, set(ids))
    checker.problems.extend("missing required row: %s" % name for name in REQUIRED_ROWS if name not in ids)
    checker.problems.extend("row %s is there more than once" % name for name in sorted(set(ids)) if ids.count(name) > 1)
    for row in rows:
        checker.row(row)
    checker.decision(matrix, rows)
    return checker.problems + _address_problems(root)


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    path = arguments[0] if arguments else DEFAULT_MATRIX
    try:
        with open(path, encoding="utf-8") as handle:
            matrix = json.load(handle)
        problems = validate(matrix, ROOT) if isinstance(matrix, dict) else ["the matrix must be an object"]
    except (OSError, ValueError) as error:
        problems = ["cannot read the matrix: %s" % type(error).__name__]
    for problem in problems:
        print("error %s" % problem)
    if not problems:
        counts = {status: sum(row["status"] == status for row in matrix["rows"]) for status in STATUSES}
        summary = ", ".join("%d %s" % (counts[status], status) for status in STATUSES)
        print("Gate C matrix: valid, decision %s (%s)" % (matrix["decision"], summary))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

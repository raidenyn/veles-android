"""Tests of the Gate C matrix validator (OTP-20). Matrices are built here; files are made in a temporary root."""
from __future__ import annotations

import contextlib
import copy
import hashlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import check_gate_c_matrix as gate_c  # noqa: E402

ROOT = gate_c.ROOT
EVIDENCE = "docs/evidence/gate-c/abc1234"
WORDS = "All, but no reboot"
PASSED = {
    "commit": "abc1234",
    "paths": [EVIDENCE + "/run.log"],
    "identities": {name: "x" for name in ("app", "extension", "host", "os", "chrome", "adapter")},
    "clock": "offset read before the run",
    "time": "2026-12-28T10:00Z",
    "adjudication": EVIDENCE + "/adjudication.md",
}
EVIDENCE_OF = {
    "NOT RUN": {"reason": "planned"},
    "PASS": PASSED,
    "FAIL": PASSED,
    "REUSED": {"paths": [EVIDENCE + "/run.log"], "commit": "abc1234", "unchanged": "no change since"},
    "AUTOMATED": {"tests": ["tests/one.py"], "ci_job": "rust / unit-tests"},
    "EXCEPTION": {"words": WORDS, "date": "2026-12-27", "recorded_in": "record.md"},
}


def row(row_id, status="NOT RUN"):
    return {
        "id": row_id,
        "area": "area",
        "platform": "phone",
        "case": gate_c.REQUIRED_ROWS[row_id],
        "claim": "claim",
        "status": status,
        "not_shown": "nothing",
        "evidence": copy.deepcopy(EVIDENCE_OF[status]),
    }


def matrix(status="NOT RUN", decision="OPEN", reference=None):
    return {
        "decision": decision,
        "decision_reference": reference,
        "rows": [row(row_id, status) for row_id in gate_c.REQUIRED_ROWS],
    }


class ValidateTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
        self.write(EVIDENCE + "/run.log", "a run\n")
        self.write(EVIDENCE + "/adjudication.md", "confirmed\n")
        self.write("tests/one.py", "")
        self.write("record.md", 'Answer: "%s"\n' % WORDS)
        self.sums()

    def write(self, name, text):
        path = os.path.join(self.root, *name.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)

    def sums(self, names=("run.log", "adjudication.md")):
        lines = []
        for name in names:
            with open(os.path.join(self.root, *EVIDENCE.split("/"), name), "rb") as handle:
                lines.append("%s  ./%s\n" % (hashlib.sha256(handle.read()).hexdigest(), name))
        self.write(EVIDENCE + "/SHA256SUMS", "".join(lines))

    def problems(self, data):
        return gate_c.validate(data, self.root)

    def one_problem(self, change, status="NOT RUN"):
        data = matrix()
        data["rows"][0] = row(data["rows"][0]["id"], status)
        change(data["rows"][0])
        problems = self.problems(data)
        self.assertEqual(len(problems), 1, problems)
        return problems[0]

    def test_a_complete_matrix_of_each_status_passes(self):
        for status in gate_c.STATUSES:
            self.assertEqual(self.problems(matrix(status)), [], status)

    def test_missing_row(self):
        data = matrix()
        removed = data["rows"].pop()["id"]
        self.assertEqual(self.problems(data), ["missing required row: %s" % removed])

    def test_duplicate_row_and_wrong_case(self):
        data = matrix()
        data["rows"].append(copy.deepcopy(data["rows"][0]))
        self.assertIn("more than once", self.problems(data)[0])
        self.assertIn("case", self.one_problem(lambda item: item.update(case="another")))

    def test_unknown_or_missing_field(self):
        self.assertIn("status", self.one_problem(lambda item: item.update(status="SIMULATED")))
        self.assertIn("extra", self.one_problem(lambda item: item.update(extra=1)))
        self.assertIn("not_shown", self.one_problem(lambda item: item.pop("not_shown")))
        self.assertIn("claim", self.one_problem(lambda item: item.update(claim="")))
        self.assertIn("platform", self.one_problem(lambda item: item.update(platform="linux")))
        data = matrix()
        data["note"] = "x"
        self.assertIn("note", self.problems(data)[0])
        self.assertEqual(self.problems(dict(matrix(), rows="none")), ["rows must be a list of objects"])

    def test_each_status_needs_its_proof(self):
        for status, evidence in EVIDENCE_OF.items():
            for name in evidence:
                problem = self.one_problem(lambda item, name=name: item["evidence"].pop(name), status)
                self.assertIn(name, problem, status)
            self.assertIn("other", self.one_problem(lambda item: item["evidence"].update(other="x"), status))

    def test_pass_needs_every_identity(self):
        self.assertIn("adapter", self.one_problem(lambda item: item["evidence"]["identities"].pop("adapter"), "PASS"))

    def test_reused_says_why_or_which_row(self):
        def covered(item, by):
            del item["evidence"]["unchanged"]
            item["evidence"]["covered_by"] = by

        data = matrix()
        data["rows"][0] = row(data["rows"][0]["id"], "REUSED")
        covered(data["rows"][0], data["rows"][1]["id"])
        self.assertEqual(self.problems(data), [])
        self.assertIn("covered_by", self.one_problem(lambda item: covered(item, "W.none"), "REUSED"))
        self.assertIn("covered_by", self.one_problem(lambda item: covered(item, item["id"]), "REUSED"))
        both = self.one_problem(lambda item: item["evidence"].update(covered_by="P.reboot"), "REUSED")
        self.assertIn("covered_by", both)

    def test_paths_must_exist_inside_the_repository(self):
        for bad in ("docs/absent.log", "../outside", "/etc/hosts", EVIDENCE + "/../abc1234/run.log"):
            change = lambda item, bad=bad: item["evidence"].update(paths=[bad])
            self.assertIn(bad, self.one_problem(change, "REUSED"), bad)
        self.assertIn("absent", self.one_problem(lambda item: item["evidence"].update(tests=["absent"]), "AUTOMATED"))

    def test_checksums(self):
        self.sums(("adjudication.md",))
        self.assertIn("not listed", self.one_problem(lambda item: None, "REUSED"))
        os.remove(os.path.join(self.root, *EVIDENCE.split("/"), "SHA256SUMS"))
        self.assertIn("no SHA256SUMS", self.one_problem(lambda item: None, "REUSED"))
        self.sums()
        sums = os.path.join(self.root, *EVIDENCE.split("/"), "SHA256SUMS")
        with open(sums, "a", encoding="utf-8") as handle:
            handle.write("# a comment, as sha256sum allows\n")
        self.assertEqual(self.problems(matrix("REUSED")), [])
        self.write(EVIDENCE + "/run.log", "changed\n")
        self.assertIn("run.log", self.one_problem(lambda item: None, "REUSED"))

    def test_address_in_the_new_evidence(self):
        for name, address in (("note.md", "AA:bb:0C:1d:2E:3f"), ("log.txt", "aa-bb-cc-dd-ee-ff")):
            self.write(EVIDENCE + "/" + name, "link %s ended\n" % address)
            problems = self.problems(matrix())
            self.assertEqual(len(problems), 1, problems)
            self.assertIn(name, problems[0])
            self.assertNotIn(address, problems[0])
            os.remove(os.path.join(self.root, *EVIDENCE.split("/"), name))
        self.write(EVIDENCE + "/cert.txt", ":".join(["AB"] * 32) + " 10:22:33\n")
        self.assertEqual(self.problems(matrix()), [])

    def test_exception_quotes_the_owner(self):
        for name, value in (("words", "Yes"), ("date", "yesterday"), ("recorded_in", "tests/one.py")):
            change = lambda item, name=name, value=value: item["evidence"].update({name: value})
            self.assertTrue(self.one_problem(change, "EXCEPTION"), name)

    def test_decision(self):
        reference = {"words": WORDS, "date": "2026-12-27", "recorded_in": "record.md"}
        self.assertEqual(self.problems(matrix("PASS", "ACCEPTED", reference)), [])
        self.assertEqual(self.problems(matrix("FAIL", "REJECTED", reference)), [])
        for status in ("NOT RUN", "FAIL"):
            problems = self.problems(matrix(status, "ACCEPTED", reference))
            self.assertIn("ACCEPTED", problems[0], status)
        for decision in ("ACCEPTED", "REJECTED"):
            self.assertIn("decision_reference", self.problems(matrix("PASS", decision))[0])
        self.assertIn("decision_reference", self.problems(matrix("PASS", "OPEN", reference))[0])
        self.assertIn("decision", self.problems(matrix("PASS", "MAYBE"))[0])

    def test_simulated_result_is_no_pass(self):
        self.assertIn("simulated", self.one_problem(lambda item: item["evidence"].update(simulated=True), "PASS"))
        data = matrix()
        data["rows"][0] = row(data["rows"][0]["id"], "FAIL")
        data["rows"][0]["evidence"]["simulated"] = True
        self.assertEqual(self.problems(data), [])


class CommittedMatrixTest(unittest.TestCase):
    def test_committed_matrix_is_valid_and_open(self):
        with open(gate_c.DEFAULT_MATRIX, encoding="utf-8") as handle:
            data = json.load(handle)
        self.assertEqual(gate_c.validate(data, ROOT), [])

    def test_main(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(gate_c.main([]), 0)
        self.assertIn("Gate C matrix: valid", output.getvalue())


if __name__ == "__main__":
    unittest.main()

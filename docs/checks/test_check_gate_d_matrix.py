"""Tests of the Gate D matrix validator. Matrices are built here; files are made in a temporary root."""
from __future__ import annotations

import contextlib
import copy
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import check_gate_b_matrix as gate_b  # noqa: E402
import check_gate_c_matrix as gate_c  # noqa: E402
import check_gate_d_matrix as gate_d  # noqa: E402

PARTS = ("protocol", "cryptography", "host", "installer", "privacy")
WORDS = "Keep the placeholder for now"
OWNER = {"words": WORDS, "date": "2026-12-29", "recorded_in": "record.md"}
FIRST_REVIEW = {"commit": "abc1234", "reports": ["record.md"], "reviewer": "a model"}
REVIEW = {"commit": "def5678", "reports": ["later.md"], "reviewer": "a model"}
EVIDENCE_OF = {
    "NOT RUN": {"reason": "planned"},
    "REUSED": {"paths": ["record.md"], "commit": "abc1234", "unchanged": "no change since"},
    "AUTOMATED": {"tests": ["tests/one.py"], "ci_job": "docs / unit-tests"},
    "EXCEPTION": OWNER,
    "REVIEWED": REVIEW,
    "FAIL": REVIEW,
}


def row(row_id, status="NOT RUN"):
    return {
        "id": row_id,
        "area": "area",
        "platform": "all",
        "case": gate_d.REQUIRED_ROWS[row_id],
        "claim": "claim",
        "status": status,
        "not_shown": "nothing",
        "evidence": copy.deepcopy(EVIDENCE_OF[status]),
    }


def is_review(row_id):
    return row_id in ["D.review.%s" % part for part in PARTS]


def matrix(b_status="NOT RUN", d_status="NOT RUN", review_status="NOT RUN", decision="OPEN", gate_b_decision="OPEN"):
    rows = []
    for row_id in gate_d.REQUIRED_ROWS:
        if row_id.startswith("B."):
            rows.append(row(row_id, b_status))
        elif is_review(row_id):
            rows.append(row(row_id, review_status))
        else:
            rows.append(row(row_id, d_status))
    return {
        "decision": decision,
        "decision_reference": None if decision == "OPEN" else dict(OWNER),
        "gate_b": {
            "decision": gate_b_decision,
            "decision_reference": None if gate_b_decision == "OPEN" else dict(OWNER),
        },
        "rows": rows,
    }


def accepted(review_status="REVIEWED"):
    return matrix("REUSED", "REUSED", review_status, "ACCEPTED", "ACCEPTED")


def rounds():
    return [
        {"round": number, "commit": review["commit"], "part": part, "reviewer": "a model", "report": review["reports"][0]}
        for number, review in ((1, FIRST_REVIEW), (2, REVIEW))
        for part in PARTS
    ]


def closed():
    """The findings of round 1 that a record must hold, all fixed."""
    return [
        {"id": finding_id, "severity": "low", "part": part, "round": 1, "summary": "s", "outcome": "fixed",
         "tests": ["tests/one.py"], "checked_in": 2}
        for finding_id, part in gate_d.REQUIRED_FINDINGS.items()
    ]


def record(*extra):
    return {"rounds": rounds(), "findings": closed() + list(extra)}


def finding(**changes):
    entry = {"id": "P-1", "severity": "low", "part": "protocol", "round": 1, "summary": "s"}
    entry.update(changes)
    return record(entry)


class GateDTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
        self.write("record.md", '## A question\n\nDate: 2026-12-29. Text.\n\nAnswer: "%s"\n' % WORDS)
        self.write("later.md", "second round\n")
        self.write("tests/one.py", "one\n")

    def write(self, path, content):
        target = os.path.join(self.root, *path.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(content)

    def problems(self, gate_matrix=None, findings=None):
        return gate_d.validate(
            matrix() if gate_matrix is None else gate_matrix,
            record() if findings is None else findings,
            self.root,
        )

    def without(self, row_id):
        result = matrix()
        result["rows"] = [entry for entry in result["rows"] if entry["id"] != row_id]
        return result


class RowsTest(GateDTest):
    def test_every_gate_b_row_is_required(self):
        for row_id in gate_b.required_row_ids():
            self.assertEqual(gate_d.REQUIRED_ROWS["B.%s" % row_id], row_id)

    def test_a_missing_row_is_named(self):
        for row_id in ("B.windows.A.push", "D.sbom"):
            self.assertIn("missing required row: %s" % row_id, self.problems(self.without(row_id)))

    def test_open_matrix_without_a_candidate_is_valid(self):
        self.assertEqual(self.problems(), [])

    def test_later_evidence_is_a_reused_row(self):
        self.assertEqual(self.problems(matrix(b_status="REUSED")), [])

    def test_the_real_gate_b_record_stays_not_run(self):
        with open(os.path.join(gate_d.ROOT, "docs", "gate-b", "matrix.json"), encoding="utf-8") as handle:
            statuses = {entry["status"] for entry in json.load(handle)["rows"]}
        self.assertEqual(statuses, {"NOT RUN"})


class FindingTest(GateDTest):
    def assert_problem(self, message, review="NOT RUN", **changes):
        self.assertIn(message, self.problems(matrix(review_status=review), finding(**changes)))

    def test_fixed_needs_an_existing_test_and_a_later_round(self):
        self.assert_problem("P-1: fixed needs tests", outcome="fixed", tests=[])
        self.assert_problem(
            "P-1: no such repository file: tests/none.py", outcome="fixed", tests=["tests/none.py"], checked_in=2
        )
        self.assert_problem("P-1: checked_in names no later round", outcome="fixed", tests=["tests/one.py"], checked_in=1)
        self.assert_problem("P-1: checked_in names no later round", outcome="fixed", tests=["tests/one.py"])
        self.assert_problem("P-1: checked_in names no later round", outcome="fixed", tests=["tests/one.py"], checked_in=3)

    def test_rejected_needs_a_reason(self):
        self.assert_problem("P-1: rejected needs reason", outcome="rejected", reason="", checked_in=2)

    def test_owner_needs_the_words(self):
        for changes in ({"words": "other"}, {"words": "Keep the placeholder"}, {"date": "2026-12-28"}):
            self.assert_problem(
                "P-1: record.md has no answer with these whole words in a section of this date",
                outcome="owner",
                **dict(OWNER, **changes)
            )

    def test_complete_outcomes_are_valid(self):
        for changes in (
            {"outcome": "fixed", "tests": ["tests/one.py"], "checked_in": 2},
            {"outcome": "rejected", "reason": "not a fault", "checked_in": 2},
            dict(OWNER, outcome="owner"),
        ):
            self.assertEqual(self.problems(matrix(review_status="REVIEWED"), finding(**changes)), [], changes)

    def test_open_beside_a_finished_review(self):
        self.assert_problem("P-1: open beside a finished review of protocol", "REVIEWED", outcome="open")
        self.assertEqual(self.problems(matrix(review_status="FAIL"), finding(outcome="open")), [])

    def test_unknown_outcome(self):
        self.assert_problem("P-1: unknown outcome done", outcome="done")

    def test_a_round_names_its_report(self):
        changed = record()
        changed["rounds"][0]["report"] = "none.md"
        self.assertIn("round 1 protocol: no such repository file: none.md", self.problems(findings=changed))

    def test_the_findings_of_round_one_are_required(self):
        found = self.problems(accepted(), {"rounds": rounds(), "findings": []})
        for finding_id in ("PROTO-01", "CRYPTO-02", "HOST-05", "INST-12", "PRIV-09"):
            self.assertIn("missing required finding: %s" % finding_id, found)
        self.assertEqual(len(gate_d.REQUIRED_FINDINGS), 31)

    def test_a_required_finding_keeps_its_part_and_round(self):
        changed = record()
        changed["findings"][0].update(part="host", round=2, checked_in=3)
        self.assertIn("PROTO-01: belongs to round 1 of part protocol", self.problems(findings=changed))

    def test_the_fields_of_a_finding_are_checked(self):
        open_finding = {"outcome": "open"}
        self.assert_problem("P-1: unknown severity huge", severity="huge", **open_finding)
        self.assert_problem("P-1: unknown severity ['low']", severity=["low"], **open_finding)
        self.assert_problem("P-1: summary is empty", summary=" ", **open_finding)
        for bad in ("1", [1], None, True, 0):
            self.assert_problem("P-1: round must be a positive integer", round=bad, **open_finding)
        self.assert_problem("P-1: unknown part ['host']", part=["host"], **open_finding)


class ReviewRowTest(GateDTest):
    def test_a_finished_review_needs_a_round_of_its_part(self):
        changed = record()
        changed["rounds"] = [entry for entry in changed["rounds"] if entry["part"] != "host"]
        for status in ("FAIL", "REVIEWED"):
            found = self.problems(matrix(review_status=status), changed)
            self.assertIn("D.review.host: no round of part host", found)

    def test_reviewed_needs_a_second_round(self):
        changed = record()
        changed["rounds"] = [entry for entry in changed["rounds"] if entry["round"] == 1]
        self.assertIn(
            "D.review.host: REVIEWED needs a round of 2 or later",
            self.problems(matrix(review_status="REVIEWED"), changed),
        )
        failed = matrix(review_status="FAIL")
        for entry in failed["rows"]:
            if entry["id"] == "D.review.host":
                entry["evidence"] = dict(FIRST_REVIEW)
        self.assertNotIn("D.review.host", " ".join(self.problems(failed, changed)))

    def test_a_review_row_names_its_latest_round(self):
        message = "D.review.host: commit, reviewer and reports differ from round 2"
        for name, value in (("commit", "abc1234"), ("reviewer", "another"), ("reports", ["tests/one.py"])):
            changed = matrix(review_status="REVIEWED")
            for entry in changed["rows"]:
                if entry["id"] == "D.review.host":
                    entry["evidence"][name] = value
            self.assertIn(message, self.problems(changed), name)

    def test_a_later_round_does_not_copy_an_earlier_one(self):
        for name, value, message in (
            ("commit", "abc1234", "round 2 host: the commit is that of an earlier round of host"),
            ("report", "record.md", "round 2 host: an earlier round already uses the report record.md"),
        ):
            changed = record()
            for entry in changed["rounds"]:
                if (entry["round"], entry["part"]) == (2, "host"):
                    entry[name] = value
            self.assertIn(message, self.problems(findings=changed), name)

    def test_a_longer_form_of_a_commit_id_is_the_same_commit(self):
        for round_commit, earlier in (("abc1234f00", "abc1234"), ("abc1234", "abc1234f00")):
            changed = record()
            for entry in changed["rounds"]:
                if entry["part"] == "host":
                    entry["commit"] = round_commit if entry["round"] == 2 else earlier
            message = "round 2 host: the commit is that of an earlier round of host"
            self.assertIn(message, self.problems(findings=changed), round_commit)

    def test_a_review_row_may_name_its_round_commit_in_another_length(self):
        changed = record()
        for entry in changed["rounds"]:
            if entry["round"] == 2:
                entry["commit"] = "def5678aaa"
        self.assertEqual(self.problems(matrix(review_status="REVIEWED"), changed), [])

    def test_a_round_with_two_reviewers_names_both(self):
        changed = record()
        changed["rounds"].append(
            {"round": 2, "commit": "def5678", "part": "host", "reviewer": "other", "report": "tests/one.py"}
        )
        both = matrix(review_status="REVIEWED")
        for entry in both["rows"]:
            if entry["id"] == "D.review.host":
                entry["evidence"].update(reviewer="a model and other", reports=["later.md", "tests/one.py"])
        self.assertEqual(self.problems(both, changed), [])

    def test_gate_c_accepts_a_part_of_the_owner_words(self):
        changed = {
            "decision": "REJECTED",
            "decision_reference": dict(OWNER, words="Keep the placeholder"),
            "rows": [],
        }
        self.assertNotIn("decision_reference", " ".join(gate_c.validate(changed, self.root)))

    def test_fail_needs_no_device_fields(self):
        self.assertEqual(self.problems(matrix(review_status="FAIL")), [])

    def test_reviewed_belongs_to_a_review_row(self):
        changed = matrix()
        changed["rows"] = [row("D.sbom", "REVIEWED") if e["id"] == "D.sbom" else e for e in changed["rows"]]
        self.assertIn("D.sbom: REVIEWED belongs to a review row", self.problems(changed))

    def test_a_review_row_takes_no_other_proof(self):
        self.assertIn("D.review.host: a review row cannot be REUSED", self.problems(matrix(review_status="REUSED")))

    def test_gate_c_knows_no_reviewed(self):
        changed = {"decision": "OPEN", "decision_reference": None, "rows": [row("D.review.host", "REVIEWED")]}
        self.assertIn("D.review.host: unknown status REVIEWED", gate_c.validate(changed, self.root))


class DecisionTest(GateDTest):
    def test_accepted_with_everything_done_is_valid(self):
        self.assertEqual(self.problems(accepted()), [])

    def test_gate_d_needs_gate_b(self):
        changed = matrix("REUSED", "REUSED", "REVIEWED", decision="ACCEPTED")
        self.assertIn("ACCEPTED needs an accepted Gate B", self.problems(changed))

    def test_open_review_blocks_gate_d(self):
        self.assertTrue(any("D.review.host" in p for p in self.problems(accepted(review_status="FAIL"))))

    def test_open_gate_d_rows_do_not_block_gate_b(self):
        self.assertEqual(self.problems(matrix("REUSED", gate_b_decision="ACCEPTED")), [])

    def test_not_run_blocks_gate_b(self):
        found = self.problems(matrix(gate_b_decision="ACCEPTED"))
        self.assertTrue(any(p.startswith("ACCEPTED with rows that did not pass: B.") for p in found))

    def test_gate_b_decision_quotes_the_owner(self):
        changed = matrix("REUSED", gate_b_decision="ACCEPTED")
        changed["gate_b"]["decision_reference"] = None
        self.assertIn("gate_b.decision_reference must quote the owner", self.problems(changed))

    def test_gate_b_is_required(self):
        changed = matrix()
        del changed["gate_b"]
        self.assertIn("matrix: missing field gate_b", self.problems(changed))


class RepositoryTest(unittest.TestCase):
    def test_the_committed_record_is_valid_and_open(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            status = gate_d.main([])
        self.assertEqual(status, 0, output.getvalue())
        self.assertTrue(output.getvalue().startswith("Gate D matrix: valid, decision OPEN, Gate B OPEN ("))


if __name__ == "__main__":
    unittest.main()

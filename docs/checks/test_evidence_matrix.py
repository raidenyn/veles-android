"""Tests of the shared evidence matrix validator: what a spec adds to it."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import evidence_matrix as em  # noqa: E402

SPEC = em.Spec(
    "Gate X",
    {"X.one": "case one"},
    ("all",),
    "docs/evidence/gate-x",
    {"REVIEWED": ("commit", "reports", "reviewer")},
)


class SpecTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
        with open(os.path.join(self.root, "record.md"), "w", encoding="utf-8") as handle:
            handle.write("record\n")

    def matrix(self, status="REVIEWED"):
        row = {
            "id": "X.one",
            "area": "a",
            "platform": "all",
            "case": "case one",
            "claim": "c",
            "status": status,
            "not_shown": "n",
            "evidence": {"commit": "abc1234", "reports": ["record.md"], "reviewer": "a model"},
        }
        return {"decision": "OPEN", "decision_reference": None, "rows": [row]}

    def test_extra_status_belongs_to_its_spec(self):
        self.assertEqual(em.validate(self.matrix(), self.root, SPEC), [])
        self.assertIn(
            "X.one: unknown status REVIEWED",
            em.validate(self.matrix(), self.root, SPEC._replace(extra={})),
        )

    def test_a_row_can_need_other_fields_for_a_status(self):
        spec = SPEC._replace(overrides={("X.one", "FAIL"): ("commit", "reports", "reviewer")})
        self.assertEqual(em.validate(self.matrix("FAIL"), self.root, spec), [])
        self.assertIn("X.one: missing field paths", em.validate(self.matrix("FAIL"), self.root, SPEC))

    def test_reports_are_files(self):
        matrix = self.matrix()
        matrix["rows"][0]["evidence"]["reports"] = ["none.md"]
        self.assertIn("X.one: no such repository file: none.md", em.validate(matrix, self.root, SPEC))


if __name__ == "__main__":
    unittest.main()

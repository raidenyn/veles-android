import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, SCRIPTS)

import open_gates as og  # noqa: E402


def matrix(gate_d, gate_b, rows):
    return {
        "decision": gate_d,
        "gate_b": {"decision": gate_b},
        "rows": [{"id": row_id, "status": status} for row_id, status in rows.items()],
    }


class RenderTest(unittest.TestCase):
    def test_open(self):
        text = og.render(matrix("OPEN", "OPEN", {"D.sbom": "NOT RUN", "B.x": "FAIL", "D.csp": "AUTOMATED"}))
        self.assertTrue(text.startswith("This is an early version, not the stable release."))
        for part in ("Gate B: OPEN", "Gate D: OPEN", "`D.sbom`", "`B.x`"):
            self.assertIn(part, text)
        self.assertNotIn("D.csp", text)
        self.assertTrue(text.endswith("\n"))

    def test_accepted(self):
        text = og.render(matrix("ACCEPTED", "ACCEPTED", {"D.sbom": "PASS"}))
        self.assertEqual(text.count("\n"), 1)
        self.assertNotIn("early version", text)

    def test_rejected_counts_as_open(self):
        self.assertIn("early version", og.render(matrix("REJECTED", "ACCEPTED", {})))


class CommandTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.matrix = os.path.join(folder.name, "matrix.json")
        self.output = os.path.join(folder.name, "gates.md")

    def run_main(self, content):
        if content is not None:
            with open(self.matrix, "w", encoding="utf-8") as handle:
                handle.write(content)
        with contextlib.redirect_stderr(io.StringIO()) as errors:
            status = og.main(["--matrix", self.matrix, "--output", self.output])
        self.errors = errors.getvalue()
        return status

    def test_writes_the_block(self):
        self.assertEqual(self.run_main(json.dumps(matrix("OPEN", "OPEN", {"D.sbom": "NOT RUN"}))), 0)
        with open(self.output, encoding="utf-8") as handle:
            self.assertIn("`D.sbom`", handle.read())

    def test_damaged(self):
        row_without_status = '{"decision": "OPEN", "gate_b": {"decision": "OPEN"}, "rows": [{"id": "D.sbom"}]}'
        row_without_id = '{"decision": "OPEN", "gate_b": {"decision": "OPEN"}, "rows": [{"status": "FAIL"}]}'
        for content in (None, "{", "[]", '{"decision": "OPEN"}', row_without_status, row_without_id):
            self.assertEqual(self.run_main(content), 1, content)
            self.assertFalse(os.path.exists(self.output))
            self.assertTrue(self.errors, content)


if __name__ == "__main__":
    unittest.main()

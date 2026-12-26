import json
import re
import unittest

from otp27.paths import REPO, ROOT

REPORT = REPO / "docs/otp-27-virtual-ble-harness.md"
MATRIX = REPO / "docs/gate-b/matrix.json"
ANSWERS = ("yes", "in part", "physical")


def section(text, title):
    return text.split(f"\n## {title}\n", 1)[1].split("\n## ", 1)[0]


def rows(text):
    """The cells of a section's table, without the header and its rule."""
    lines = [line for line in text.splitlines() if line.startswith("|")]
    return [[cell.strip() for cell in line.strip("|").split("|")] for line in lines[2:]]


class ReportTest(unittest.TestCase):
    def test_the_gate_b_table_names_every_journey_once(self):
        journeys = {row["id"].split(".", 2)[2] for row in json.loads(MATRIX.read_text())["rows"]}
        table = rows(section(REPORT.read_text(), "Gate B"))
        named = [row[0].strip("`") for row in table]
        self.assertEqual(sorted(named), sorted(journeys))
        for row in table:
            self.assertIn(row[1].strip("*"), ANSWERS, row[0])

    def test_the_recommendation_is_the_recorded_one(self):
        recorded = json.loads((ROOT / "evidence/summary.json").read_text())["recommendation"]
        written = re.search(r"^\*\*Recommendation: ([A-Z ]+)\*\*", REPORT.read_text(), re.MULTILINE)
        self.assertEqual(written[1], recorded)

"""The evaluator files stay tied to the results that were made with them.

A change of an evaluator file fails here until `evaluator-hashes.json` holds its new hash and the reason
why it differs from the hash in the committed re-evaluations.
"""

import hashlib
import json
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import strict_background_finalize as fin  # noqa: E402

RECORD = json.loads((HERE / "evaluator-hashes.json").read_text())
REEVALUATED = sorted(
    (HERE.parent / "evidence/post-grant-2026-10-26/phone-evidence/mac/reevaluation-at-head").glob(
        "*-reevaluated-at-head.json"))


class EvaluatorHashes(unittest.TestCase):
    def test_every_evaluator_file_is_recorded(self):
        self.assertEqual(set(RECORD), set(fin.EVALUATOR_FILES))

    def test_current_hashes_are_the_files(self):
        for name, entry in RECORD.items():
            self.assertEqual(entry["current"], hashlib.sha256((HERE / name).read_bytes()).hexdigest(), name)

    def test_recorded_hashes_are_those_of_the_committed_re_evaluations(self):
        self.assertTrue(REEVALUATED)
        for path in REEVALUATED:
            hashes = json.loads(path.read_text())["evaluator_provenance"]["sha256"]
            self.assertEqual({name: entry["recorded"] for name, entry in RECORD.items()}, hashes, path.name)

    def test_a_difference_has_its_reason(self):
        for name, entry in RECORD.items():
            if entry["recorded"] != entry["current"]:
                self.assertTrue((entry["reason"] or "").strip(), name)


if __name__ == "__main__":
    unittest.main()

import json
import tempfile
import unittest
from pathlib import Path

from otp27.evidence import FACTS, LOGS, Leak, build_summary, check, record

from tests.logs import good_run
from tests.test_reliability import log

FACTS_GIVEN = {"host": {"cores": 4}, "tools": {"docker": "1"}, "apk": {"sha256": "ab"}}
SECRETS = ("482913", "0f" * 16, "AB12 CD34")


def logs():
    return {"run": good_run(), "link": '{"event":"ready"}\n', "phone": "seeded markers=<5>\n",
            "reliability": log()}


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name) / "evidence"

    def test_summary(self):
        summary = build_summary(logs(), FACTS_GIVEN)
        self.assertEqual(summary["recommendation"], "ADOPT")
        self.assertEqual(summary["verdict"], {"passed": True, "problems": []})
        self.assertEqual(sorted(summary["logs"]), sorted(LOGS))
        for name in FACTS:
            self.assertEqual(summary[name], FACTS_GIVEN[name])

    def test_check_accepts_what_record_wrote(self):
        record(self.folder, logs(), FACTS_GIVEN, SECRETS)
        self.assertEqual(check(self.folder), [])

    def test_check_reports_a_changed_log(self):
        for name in LOGS:
            with self.subTest(name=name):
                record(self.folder, logs(), FACTS_GIVEN, SECRETS)
                path = self.folder / f"{name}.log"
                path.write_text(path.read_text() + "\n")
                self.assertTrue(check(self.folder))

    def test_check_reports_a_changed_summary(self):
        record(self.folder, logs(), FACTS_GIVEN, SECRETS)
        path = self.folder / "summary.json"
        summary = json.loads(path.read_text())
        summary["recommendation"] = "DO NOT ADOPT"
        path.write_text(json.dumps(summary))
        self.assertIn("recommendation", " ".join(check(self.folder)))

    def test_check_reports_a_missing_file_and_a_home_path(self):
        record(self.folder, logs(), FACTS_GIVEN, SECRETS)
        (self.folder / "phone.log").write_text("see /home/ann/x\n")
        self.assertIn("home path", " ".join(check(self.folder)))
        (self.folder / "link.log").unlink()
        self.assertIn("link.log", " ".join(check(self.folder)))

    def test_check_survives_an_unreadable_summary_and_log(self):
        record(self.folder, logs(), FACTS_GIVEN, SECRETS)
        (self.folder / "reliability.log").write_text("nonsense\n")
        self.assertTrue(check(self.folder))
        (self.folder / "summary.json").write_text("[]")
        self.assertTrue(check(self.folder))

    def test_record_refuses_a_secret_and_writes_nothing(self):
        for name, secret in (("link", SECRETS[0]), ("phone", SECRETS[1]), ("run", SECRETS[2])):
            with self.subTest(name=name):
                poisoned = logs()
                poisoned[name] += f"x {secret} y\n"
                with self.assertRaises(Leak) as raised:
                    record(self.folder, poisoned, FACTS_GIVEN, SECRETS)
                self.assertNotIn(secret, str(raised.exception))
                self.assertFalse(self.folder.exists())

    def test_digits_inside_a_longer_number_are_not_the_code(self):
        clean = logs()
        clean["link"] += '{"ms":14829130}\n'
        record(self.folder, clean, FACTS_GIVEN, SECRETS)
        self.assertEqual(check(self.folder), [])

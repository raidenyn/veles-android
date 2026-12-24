import json
import pathlib
import sys
import unittest

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import baseline  # noqa: E402
from baseline import Entry, InputError  # noqa: E402

SETUP = "limit=15 rules=1 scope=0123456789ab detekt=1 biome=2 complexipy=3 rust-code-analysis=4"


def tools():
    return json.loads((FOLDER / "tools.json").read_text("utf-8"))


class FileTest(unittest.TestCase):
    def test_round_trip(self):
        entries = [
            Entry("a b.ts", "Gen<'a, T>.next", 16),
            Entry("t.ts", 'test("\u00e9 \\"x\\"")', 40),
        ]
        text = baseline.render(SETUP, entries)
        parsed = baseline.parse(text)
        self.assertEqual(sorted(parsed.entries), sorted(entries))
        self.assertEqual(parsed.setup, SETUP)
        self.assertEqual(baseline.render(parsed.setup, parsed.entries), text)

    def test_order(self):
        text = baseline.render(SETUP, [Entry("a.kt", "f", 20), Entry("a.kt", "f", 40), Entry("A.kt", "z", 20)])
        rows = [line for line in text.splitlines() if not line.startswith("#")]
        self.assertEqual(rows, ["A.kt\tz\t20", "a.kt\tf\t40", "a.kt\tf\t20"])

    def test_malformed(self):
        good = baseline.render(SETUP, [])
        cases = {
            "two columns": good + "a.kt\tf\n",
            "bad score": good + "a.kt\tf\tx\n",
            "score at the limit": good + "a.kt\tf\t15\n",
            "wrong order": good + "b.kt\tf\t20\na.kt\tf\t20\n",
            "conflict marker": good + "<<<<<<< HEAD\n",
            "no setup": "# only a comment\n",
            "two setups": good + "# setup: limit=15\n",
        }
        for name, text in cases.items():
            with self.subTest(name), self.assertRaises(InputError) as caught:
                baseline.parse(text)
            self.assertRegex(str(caught.exception), r"line \d+|setup")


class ConfigTest(unittest.TestCase):
    def setUp(self):
        self.config = baseline.load_config(FOLDER)

    def test_language(self):
        self.assertEqual(self.config.language("a/b.kts"), "kotlin")
        self.assertEqual(self.config.language("x.d.ts"), "script")
        self.assertEqual(self.config.language("docsx/a.py"), "python")
        for path in ("docs/checks/check_site.py", "native-bridge/host/vendor/a.rs", "README.md"):
            self.assertIsNone(self.config.language(path), path)

    def test_setup_changes_with_scope(self):
        first = baseline.setup_line(self.config, tools())
        self.assertRegex(first, r"^limit=15 rules=1 scope=[0-9a-f]{12} detekt=1\.23\.7 ")
        changed = []
        for attribute, value in (("limit", 16), ("rules_version", 2), ("excludes", self.config.excludes[:-1])):
            config = baseline.load_config(FOLDER)
            setattr(config, attribute, value)
            changed.append(baseline.setup_line(config, tools()))
        other = tools()
        other["biome"]["version"] = "9"
        changed.append(baseline.setup_line(self.config, other))
        self.assertNotIn(first, changed)
        self.assertEqual(len(set(changed)), len(changed))


if __name__ == "__main__":
    unittest.main()

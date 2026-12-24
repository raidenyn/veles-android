import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from fixtures import BASELINE, SETUP, CliFixture, code  # noqa: E402

OLD_SETUP = SETUP.replace("detekt=", "detekt=0.")


class UpdateTest(CliFixture):
    def accepted(self, sources, entries, edit, expected):
        self.base(sources, entries)
        for path, text in edit.items():
            self.write(path, text)
        self.assertEqual(self.run_cli("update"), 0, self.output)
        rows = [line for line in (self.root / BASELINE).read_text().splitlines() if not line.startswith("#")]
        self.assertEqual(rows, expected)
        self.assertEqual(self.run_cli("check"), 0, self.output)
        self.assertEqual(self.run_cli("check", "--full"), 0, self.output)

    def test_split(self):
        self.accepted(
            {"a.py": code(f=247)}, [("a.py", "f", 247)], {"a.py": code(g=120, h=100)},
            ["a.py\tg\t120", "a.py\th\t100"],
        )

    def test_rename_and_move(self):
        self.accepted(
            {"a.py": code(f=40), "b.py": code(x=1)}, [("a.py", "f", 40)],
            {"a.py": code(x=2), "b.py": code(x=1, f=40)}, ["b.py\tf\t40"],
        )

    def refused(self, sources, entries, edit, own=None):
        self.base(sources, entries)
        if own is not None:
            self.write_baseline(own)
        for path, text in edit.items():
            self.write(path, text)
        before = (self.root / BASELINE).read_bytes()
        self.assertEqual(self.run_cli("update"), 1, self.output)
        self.assertEqual((self.root / BASELINE).read_bytes(), before)

    def test_new_complexity(self):
        self.refused({"a.py": code(f=1)}, [], {"a.py": code(f=1, g=30)})

    def test_split_that_adds(self):
        self.refused({"a.py": code(f=40)}, [("a.py", "f", 40)], {"a.py": code(f=14, g=30)})

    def test_exemption(self):
        self.refused({"a.py": code(f=1)}, [], {"a.py": code(f=1) + "# exempt\n"})

    def test_ceiling(self):
        self.refused({"a.js": code(f=255)}, [("a.js", "f", 255)], {})

    def test_above_the_own_lowered_entry(self):
        self.refused(
            {"a.py": code(f=40)}, [("a.py", "f", 40)], {"a.py": code(f=35)}, own=[("a.py", "f", 30)]
        )

    def test_other_setup_writes_higher_numbers(self):
        self.base({"a.py": code(f=24)}, [("a.py", "f", 20)], OLD_SETUP)
        self.assertEqual(self.run_cli("update"), 0, self.output)
        self.assertIn("a.py\tf\t24", (self.root / BASELINE).read_text())

    def test_first_baseline(self):
        self.base({"a.py": code(f=30)})
        self.assertEqual(self.run_cli("update"), 0, self.output)
        first = (self.root / BASELINE).read_bytes()
        self.assertEqual(self.run_cli("update"), 0, self.output)
        self.assertEqual((self.root / BASELINE).read_bytes(), first)


if __name__ == "__main__":
    unittest.main()

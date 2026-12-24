import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from fixtures import BASELINE, SETUP, CliFixture, code  # noqa: E402

OLD_SETUP = SETUP.replace("detekt=", "detekt=0.")


class CheckTest(CliFixture):
    def verdicts(self):
        """Both modes give the same exit code."""
        first = self.run_cli("check"), self.output
        second = self.run_cli("check", "--full"), self.output
        self.assertEqual(first[0], second[0], (first[1], second[1]))
        return second

    def check(self, code_value, pattern=None):
        value, output = self.verdicts()
        self.assertEqual(value, code_value, output)
        if pattern:
            self.assertRegex(output, pattern)

    def test_16_fails_15_passes(self):
        self.base({"a.py": code(f=1)}, [])
        self.write("a.py", code(f=1, g=15))
        self.check(0)
        self.write("a.py", code(f=1, g=16))
        self.check(1, r"a.py:2 g scores 16, the limit is 15: new function above the limit")

    def test_untracked_file(self):
        self.base({}, [])
        self.write("new.py", code(g=16))
        self.check(1, "new.py:1 g scores 16")

    def test_listed_gets_worse(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write("a.py", code(f=26))
        self.check(1, r"f scores 26, its baseline entry is 25: a listed function got worse")

    def test_improvement_is_stale(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write("a.py", code(f=17))
        self.check(1, r"f scores 17, its baseline entry is 25: baseline out of date")
        self.assertOutput(r"to update the baseline: python3 -I verify/complexity/cli.py update")

    def test_entry_raised_by_hand(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write_baseline([("a.py", "f", 30)])
        self.check(1, "baseline out of date")

    def test_entry_and_code_raised(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write("a.py", code(f=30))
        self.write_baseline([("a.py", "f", 30)])
        self.check(1, "f scores 30, its baseline entry is 25")

    def test_entry_deleted_by_hand(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write_baseline([])
        self.check(1, "it has no baseline entry")

    def test_exemption(self):
        self.base({"a.py": code(f=1)}, [])
        self.write("a.py", code(f=1) + "# exempt\n")
        self.check(1, r"a.py:1 exemption is not allowed")

    def test_detekt_pin_is_checked_without_a_kotlin_change(self):
        self.base({"a.py": code(f=1), "android/gradle/libs.versions.toml": 'detekt = "0.0.1"\n'}, [])
        self.check(2, "the Android build pins detekt 0.0.1")

    def test_a_raised_limit_is_solved_by_update(self):
        old = SETUP.replace("limit=15", "limit=10")
        self.base({"a.py": code(f=12)}, [("a.py", "f", 12)], setup=old)
        self.check(1, "setup line differs")
        self.assertEqual(self.run_cli("update"), 0, self.output)
        self.check(0)

    def test_duplicated_row_fails_in_both_modes(self):
        self.base({"a.py": code(f=20)}, [("a.py", "f", 20)])
        self.write_baseline([("a.py", "f", 20), ("a.py", "f", 20)])
        self.check(1, "out of date")

    def test_full_run_says_that_the_baseline_is_the_first(self):
        self.base({"a.py": code(f=1)})
        self.write_baseline([])
        self.assertEqual(self.run_cli("check", "--full"), 0, self.output)
        self.assertOutput("no baseline at the merge base")

    def test_ceiling(self):
        self.base({"a.js": code(f=255)}, [("a.js", "f", 255)])
        self.write("a.js", code(f=255) + "// x\n")
        self.check(1, "too high to compare")

    def test_baseline_missing(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        (self.root / BASELINE).unlink()
        self.check(1, "baseline.tsv is missing")

    def test_first_baseline(self):
        self.base({"a.py": code(f=1)})
        self.write("a.py", code(f=25))
        self.write_baseline([("a.py", "f", 25)])
        self.assertEqual(self.run_cli("check"), 0, self.output)
        self.assertOutput("no baseline at the merge base")
        self.assertOutput("full")

    def test_modes(self):
        self.base({"a.py": code(f=1), "README.md": "x"}, [])
        self.write("README.md", "y")
        self.assertEqual(self.run_cli("check"), 0, self.output)
        self.assertEqual(self.fake.calls, [])
        for path in (BASELINE, "verify/complexity/tests/x.md"):
            self.write_baseline([])
            self.write(path, (self.root / path).read_text() if path == BASELINE else "t")
            self.run_cli("check")
            self.assertOutput(r"\(incremental")
        self.write("verify/complexity/names.grit", "x")
        self.run_cli("check")
        self.assertOutput(r"full: verify/complexity/names.grit changed")

    def test_full_for_other_setup_and_no_merge_base(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)], OLD_SETUP)
        self.write_baseline([("a.py", "f", 25)])
        self.run_cli("check")
        self.assertOutput("full: the setup line differs")
        self.git("update-ref", "-d", "refs/remotes/origin/master")
        self.run_cli("check")
        self.assertOutput("full: no merge base")

    def test_setup_change_measures_the_base(self):
        self.base({"a.py": code(f=24)}, [("a.py", "f", 20)], OLD_SETUP)
        self.write_baseline([("a.py", "f", 24)])
        self.assertEqual(self.run_cli("check"), 0, self.output)
        self.write("a.py", code(f=25))
        self.write_baseline([("a.py", "f", 24)])
        self.assertEqual(self.run_cli("check"), 1, self.output)

    def test_own_setup_is_old(self):
        self.base({"a.py": code(f=25)}, [("a.py", "f", 25)])
        self.write_baseline([("a.py", "f", 20)], OLD_SETUP)
        self.assertEqual(self.run_cli("check"), 1, self.output)
        self.assertEqual(self.output.count("FAIL"), 2, self.output)  # finding and result line
        self.assertOutput("baseline out of date")
        self.assertOutput("to update the baseline")
        self.write("a.py", code(f=25, g=30))
        self.run_cli("check")
        self.assertOutput("g scores 30, the limit is 15")

    def test_names_of_both_trees(self):
        self.base({"a.js": code(f=20)}, [("a.js", "f", 20)], OLD_SETUP)
        self.write("a.js", code(f=14))
        self.write_baseline([])
        self.run_cli("check")
        self.assertIn("a.js", self.fake.calls[-1][2])
        self.assertIn("a.js", self.fake.calls[-1][1])

    def test_require_base(self):
        self.base({"a.py": code(f=1)}, [])
        self.git("update-ref", "-d", "refs/remotes/origin/master")
        self.assertEqual(self.run_cli("check"), 0, self.output)
        self.assertEqual(self.run_cli("check", "--require-base"), 2, self.output)
        self.assertRegex(self.lines[-1], "^complexity: ERROR")

    def test_environment_errors(self):
        self.base({"a.py": code(f=1)}, [])

        def broken(*arguments):
            raise ValueError("boom")

        self.assertEqual(self.run_cli("check", "--full", measure=broken), 2)
        self.assertRegex(self.lines[-1], "^complexity: ERROR.*boom")
        self.write(BASELINE, "garbage\n")
        self.assertEqual(self.run_cli("check"), 2)
        self.assertEqual(self.run_cli("frobnicate"), 2)

    def test_time_limit(self):
        self.base({"a.py": code(f=1)}, [])
        times = iter([0.0, 0.0, 500.0, 500.0, 500.0])

        def slow(head, base, config, box, run, named):
            run(["true"])

        self.assertEqual(self.run_cli("check", "--full", clock=lambda: next(times), measure=slow), 2)
        self.assertOutput("time limit")

    def test_same_verdict(self):
        base = {"a.py": code(f=30), "b.py": code(g=40, h=2)}
        entries = [("a.py", "f", 30), ("b.py", "g", 40)]
        edits = {
            "add": lambda: self.write("c.py", code(n=20)),
            "raise": lambda: self.write("a.py", code(f=31)),
            "lower": lambda: self.write("a.py", code(f=20)),
            "delete function": lambda: self.write("b.py", code(h=2)),
            "delete file": lambda: (self.root / "a.py").unlink(),
            "rename file": lambda: (self.root / "a.py").rename(self.root / "z.py"),
            "move": lambda: [self.write("b.py", code(h=2)), self.write("a.py", code(f=30, g=40))],
            "move and raise": lambda: [self.write("b.py", code(h=2)), self.write("a.py", code(f=30, g=41))],
        }
        self.base(base, entries)
        for name, edit in edits.items():
            with self.subTest(name):
                self.git("checkout", "-q", "--", ".")
                self.git("clean", "-q", "-fd")
                edit()
                self.verdicts()


if __name__ == "__main__":
    unittest.main()

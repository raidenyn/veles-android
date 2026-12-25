import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from fixtures import CliFixture, code  # noqa: E402


class ShowTest(CliFixture):
    def setUp(self):
        super().setUp()
        self.base({"a.py": code(f=40, g=12, h=3), "r.md": "x"}, [("a.py", "f", 40)])

    def test_listed_and_near(self):
        self.assertEqual(self.run_cli("show", "a.py"), 0, self.output)
        self.assertOutput(r"a.py:1 f 40 listed \(entry 40\)")
        self.assertOutput(r"a.py:2 g 12")
        self.assertNotIn(" h 3", self.output)

    def test_listed_below_near_is_printed(self):
        self.write("a.py", code(f=5))
        self.run_cli("show", "a.py")
        self.assertOutput(r"f 5 listed \(entry 40\)")

    def test_absolute_and_dotted_paths(self):
        for name in (str(self.root / "a.py"), "../{}/a.py".format(self.root.name)):
            with self.subTest(name=name):
                self.assertEqual(self.run_cli("show", name), 0, self.output)
                self.assertOutput(r"a.py:1 f 40 listed \(entry 40\)")

    def test_out_of_scope(self):
        self.assertEqual(self.run_cli("show", "r.md"), 0)
        self.assertOutput("r.md not measured")

    def test_missing_and_no_argument(self):
        self.assertEqual(self.run_cli("show", "nope.py"), 2)
        self.assertEqual(self.run_cli("show"), 2)


if __name__ == "__main__":
    unittest.main()

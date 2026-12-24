import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from real import ToolTest  # noqa: E402

import python_lang  # noqa: E402
from baseline import InputError  # noqa: E402

SOURCE = """
class A:
    @property
    def m(self):
        if self: pass

    @m.setter
    def m(self, v):
        if v: pass

    class B:
        def z(self):
            if self: pass

if True:
    def guarded(a):
        if a: pass
"""


class PythonTest(ToolTest):
    adapter = python_lang

    def test_names(self):
        result = self.measure({"a.py": SOURCE})
        self.assertEqual(self.named(result), sorted([("A.m", 1), ("A.m", 1), ("A.B.z", 1), ("guarded", 1)]))
        self.assertEqual([s.line for s in result.scores if s.name == "guarded"], [16])

    def test_exemptions_keep_the_score(self):
        ignore = "# complexipy" + ": ignore"
        noqa = "# noqa" + ": complexipy"
        source = "def f(a):  {}\n    if a: pass\n{}\ndef g(a):\n    if a: pass\n".format(ignore, noqa)
        result = self.measure({"a.py": source})
        self.assertEqual([e.line for e in result.exemptions], [1, 4])
        self.assertEqual(self.named(result), [("f", 1), ("g", 1)])

    def test_syntax_error(self):
        with self.assertRaisesRegex(InputError, "bad.py"):
            self.measure({"bad.py": "def f(:\n"})

    def test_empty_file(self):
        result = self.measure({"e.py": ""})
        self.assertEqual((result.scores, result.files), ([], ["e.py"]))


if __name__ == "__main__":
    unittest.main()

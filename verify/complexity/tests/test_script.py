import sys
import pathlib
import json
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from real import ToolTest, run  # noqa: E402

import script  # noqa: E402
from baseline import InputError  # noqa: E402

NAMES = """
class A {
  run(a) { if (a) {} if (a) {} }
  #priv(a) { if (a) {} if (a) {} }
  get v() { if (this) {} if (this) {} return 1 }
  constructor(a) { if (a) {} if (a) {} }
  static { if (this) {} if (this) {} }
  field = (a) => { if (a) {} if (a) {} }
}
const o = { m(a) { if (a) {} if (a) {} }, "q-r": (a) => { if (a) {} if (a) {} } }
namespace N { export function g(a) { if (a) {} if (a) {} } }
export default function (a) { if (a) {} if (a) {} }
let zz; zz = (a) => { if (a) {} if (a) {} }
function outer(a) { if (a) {} if (a) {} function inner(b) { if (b) {} if (b) {} } }
;((a) => { if (a) {} if (a) {} })(1)
describe("a b", () => { it("c", (a) => { if (a) {} if (a) {} }) })
rows.forEach((a) => { if (a) {} if (a) {} })
it.each(rows)("n", (a) => { if (a) {} if (a) {} })
"""

EXPECTED = [
    "A.#priv", "A.constructor", "A.field", "A.run", "A.static", "A.v", "N.g", "default",
    'describe("a b").it("c")', 'each("n")', "forEach(callback)", "m", "outer", "outer.inner",
    "q-r", "zz", "<anonymous>",
]


class ScriptTest(ToolTest):
    adapter = script

    def test_names(self):
        result = self.measure({"head/a.ts": NAMES})
        names = sorted(s.name for s in result.scores)
        for expected in EXPECTED:
            self.assertIn(expected, names)

    def test_unicode_column_and_arrow_string(self):
        source = 'const t = "\U0001F600 \u00e9"; const f = (a = "=>") => { if (a) {} if (a) {} }\n'
        self.assertEqual(self.named(self.measure({"head/a.js": source})), [("f", 2)])

    def test_accessors_and_static_blocks_are_scored(self):
        source = (
            "class A {\n  get v() { if (this) {} if (this) {} return 1 }\n"
            "  set w(x) { if (x) {} if (x) {} }\n  static { if (this) {} if (this) {} }\n}\n"
            "const o = { get y() { if (this) {} if (this) {} return 1 } }\n"
        )
        result = self.measure({"head/a.ts": source})
        self.assertEqual(self.named(result), [("A.static", 2), ("A.v", 2), ("A.w", 2), ("y", 2)])

    def test_no_suppression_form_hides_a_function(self):
        rule = "lint/complexity/noExcessiveCognitiveComplexity: x"
        forms = [
            "/*\n{0} " + rule + "\n*/",
            "// {0} lint(complexity/noExcessiveCognitiveComplexity): x",
            "/* note\n   {0} " + rule + " */",
            "// {0} " + rule,
        ]
        for form in forms:
            with self.subTest(form=form):
                source = form.format("biome" + "-ignore") + "\nfunction a(x) { if (x) {} if (x) {} }\n"
                result = self.measure({"head/a.ts": source})
                self.assertEqual(self.named(result), [("a", 2)])
                self.assertEqual(len(result.exemptions), 1)

    def test_every_accessor_and_static_block_form_is_scored(self):
        body = "{ if (this) {} if (this) {} return 1 }"
        forms = [
            "class A { get [K[0]]() %s }",
            "class A { get /*c*/ x() %s }",
            "class A { get // c\n x() %s }",
            "class A { get [\n K\n ]() %s }",
            "class A { set 'a\\'b'(v) %s }",
            "class A { @dec('// get') public static get x() %s }",
            "class A { static /*c*/ %s }".replace("%s", "{ if (this) {} if (this) {} }") + "%.0s",
            "const o = { get [K.a[0]]() %s }",
        ]
        for form in forms:
            with self.subTest(form=form):
                result = self.measure({"head/a.ts": form % body})
                self.assertEqual([s.score for s in result.scores], [2])

    def test_accessor_nested_in_a_decorator_or_a_name(self):
        body = "{ if (this) {} if (this) {} return 1 }"
        forms = [
            "class A { @dec({ get y() { return 1 } }) get x() %s }",
            "class A { @dec(class { get y() { return 1 } }) get x() %s }",
            "class A { @dec({ get y() { return 1 } }) set x(v) %s }",
            "class A { get [({ get y() { return 'k' } }).y]() %s }",
        ]
        for form in forms:
            with self.subTest(form=form):
                result = self.measure({"head/a.ts": form % body})
                self.assertEqual([s.score for s in result.scores], [2])

    def test_an_accessor_that_stays_is_an_error(self):
        source = "class A { @dec(/'/) get /*' get */ x() { if (this) {} if (this) {} return 1 } }\n"
        with self.assertRaisesRegex(InputError, "a.ts:1: an accessor"):
            self.measure({"head/a.ts": source})

    def test_title_with_an_escaped_quote(self):
        source = "test('a \\'b\\' c', () => { if (x) {} if (x) {} })\n"
        result = self.measure({"head/a.ts": source})
        self.assertEqual(self.named(result), [("test(\"a \\'b\\' c\")", 2)])

    def test_an_unclosed_title_with_many_backslashes_ends(self):
        call = 'test("' + "\\a" * 40
        name = script._call_name([call], ((1, 1), (1, len(call) + 1)), "test")
        self.assertEqual(name, "test(callback)")

    def test_offsets_survive_a_byte_order_mark_and_wide_characters(self):
        body = "{ if (this) {} if (this) {} }"
        source = "class A { static " + body + " }\r\nconst s = '\U0001F600'; class B { static " + body + " }\r\n"
        for name, text in (("plain", source), ("mark", "\ufeff" + source)):
            with self.subTest(name=name):
                result = self.measure({"head/a.ts": text})
                self.assertEqual(self.named(result), [("A.static", 2), ("B.static", 2)])

    def test_get_and_set_as_plain_names_stay(self):
        source = (
            "const f = get as (x: string) => string;\nif (get in (o)) {}\nlet x = o.get\n"
            "if (x) {}\nlet y = set instanceof (Object)\n"
            "test('get foo (bar)', () => { if (x) {} if (x) {} })\n"
            "test('static { x', () => { if (x) {} if (x) {} })\n"
        )
        result = self.measure({"head/a.ts": source})
        self.assertEqual(
            self.named(result), [('test("get foo (bar)")', 2), ('test("static { x")', 2)]
        )

    def test_tsx(self):
        source = "export const C = (p) => { if (p) { return <b/> } if (p) {} return null }\n"
        self.assertEqual(self.named(self.measure({"head/a.tsx": source})), [("C", 2)])

    def test_exemptions(self):
        ignore = "// biome" + "-ignore"
        source = (
            "{0} lint/complexity/noExcessiveCognitiveComplexity: x\nfunction a(x) {{ if (x) {{}} if (x) {{}} }}\n"
            "{0}-all lint: x\n{0}-start lint/complexity: x\n{0} lint/style/useConst: x\nlet q = 1\n"
        ).format(ignore)
        result = self.measure({"head/a.ts": source})
        self.assertEqual([e.line for e in result.exemptions], [1, 3, 4])

    def test_unused_complexity_exemption_is_a_finding_not_an_error(self):
        source = "// biome" + "-ignore lint/complexity: x\nlet q = 1\n"
        self.assertEqual(len(self.measure({"head/a.ts": source}).exemptions), 1)

    def test_parse_error(self):
        with self.assertRaisesRegex(InputError, "bad.ts"):
            self.measure({"head/bad.ts": "function a( {\n", "head/good.ts": "let x = 1\n"})

    def test_empty_file(self):
        result = self.measure({"head/e.js": ""})
        self.assertEqual((result.scores, result.files), ([], ["head/e.js"]))

    def test_ceiling(self):
        source = "function f(a) {\n" + "if (a) {}\n" * 400 + "}\n"
        self.assertEqual(self.named(self.measure({"head/a.js": source})), [("f", 255)])
        self.assertEqual(script.CEILING, 255)

    def test_missing_file_in_summary(self):
        def fewer(argv, stdin=None):
            code, out, err = run(argv)
            report = json.loads(out)
            report["summary"]["unchanged"] -= 1
            return code, json.dumps(report), err

        with self.assertRaisesRegex(InputError, "read 0 of 1"):
            self.measure({"head/a.js": "let x = 1\n"}, run=fewer)


if __name__ == "__main__":
    unittest.main()

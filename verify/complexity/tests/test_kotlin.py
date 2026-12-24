import pathlib
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from real import FOLDER, ToolTest, toolbox  # noqa: E402

import kotlin  # noqa: E402
from baseline import InputError  # noqa: E402

NAMES = """
package x
class A {
    fun a() { if (true) {} }
    companion object { fun c() { if (true) {} } }
    object N { fun n() { if (true) {} } }
}
fun String.ext() { if (true) {} }
fun over(a: Int) { if (a > 0) {} }
fun over(a: String) { if (a == "") {} }
fun `test name with spaces`() { if (true) {} }
fun outer() {
    fun inner() { if (true) {} }
    if (true) {}
}
"""

SAMPLE = """
fun sample(a: Int, b: Boolean): Int {
    if (a > 0 && b || a < -5) {
        for (i in 0..a) {
            if (i == 2) { return 1 } else if (i == 3) { return 2 } else { continue }
        }
    }
    when (a) { 1 -> if (b) 2 else 3
        else -> 4 }
    loop@ while (b) { if (a > 1) break@loop }
    return if (a > 0) sample(a - 1, b) else 0
}
"""


class KotlinTest(ToolTest):
    adapter = kotlin

    def test_names(self):
        result = self.measure({"a.kt": NAMES})
        self.assertEqual(
            self.named(result),
            sorted(
                [
                    ("A.a", 1),
                    ("A.Companion.c", 1),
                    ("A.N.n", 1),
                    ("ext", 1),
                    ("over", 1),
                    ("over", 1),
                    ("test name with spaces", 1),
                    ("outer", 3),
                ]
            ),
        )
        self.assertEqual(result.files, ["a.kt"])

    def test_same_as_detekt(self):
        result = self.measure({"s.kt": SAMPLE})
        config = self.folder / "detekt.yml"
        config.write_text(
            "complexity:\n  CognitiveComplexMethod:\n    active: true\n    threshold: 1\n", "utf-8"
        )
        report = self.folder / "report.xml"
        jar = self.box.locate("detekt")
        subprocess.run(
            [toolbox.java({}), "-jar", jar, "-c", str(config), "-i", str(self.folder / "s.kt"),
             "-r", "xml:" + str(report)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        messages = [e.get("message") for e in xml.etree.ElementTree.parse(str(report)).iter("error")]
        self.assertEqual(len(messages), 1)
        self.assertIn("complexity: {})".format(result.scores[0].score), messages[0])

    def test_exemptions(self):
        source = (
            '@file:Suppress("detekt:complexity")\n'
            '@Suppress("CognitiveComplexMethod")\n'
            "fun a() { if (true) {} }\n"
            'fun b() { @SuppressWarnings("all") val x = 1 }\n'
            '@Suppress("CyclomaticComplexMethod")\n'
            "fun c() {}\n"
            '@Suppress(names = ["CognitiveComplexMethod"])\n'
            "fun d() {}\n"
            '@Suppress("detekt.complexity.CognitiveComplexMethod")\n'
            "fun e() {}\n"
        )
        result = self.measure({"a.kt": source})
        self.assertEqual([e.line for e in result.exemptions], [1, 2, 4, 7, 9])
        self.assertIn(("a", 1), self.named(result))

    def test_parse_error(self):
        with self.assertRaisesRegex(InputError, "bad.kt"):
            self.measure({"bad.kt": "fun a( {\n", "good.kt": "fun g() {}\n"})

    def test_empty_file(self):
        result = self.measure({"e.kt": ""})
        self.assertEqual((result.scores, result.files), ([], ["e.kt"]))


if __name__ == "__main__":
    unittest.main()

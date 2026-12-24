import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from real import ToolTest  # noqa: E402

import rust  # noqa: E402
from baseline import InputError  # noqa: E402

NAMES = """
struct Foo;
trait Tr {}
impl Foo { fn m(&self) { if true {} } }
impl Tr for Foo { fn m(&self) { if true {} } }
struct Gen<T>(T);
impl<T> Gen<T> { fn g(&self) { if true {} } }
trait T2 { fn d(&self) { if true {} } }
mod tests { fn t() { if true {} } }
#[cfg(a)]
fn v() { if true {} }
#[cfg(b)]
fn v() { let c = || if true {}; }
"""


class RustTest(ToolTest):
    adapter = rust

    def test_names(self):
        result = self.measure({"a.rs": NAMES})
        self.assertEqual(
            self.named(result),
            sorted(
                [
                    ("Foo.m", 1),
                    ("Foo.m", 1),
                    ("Gen<T>.g", 1),
                    ("T2.d", 1),
                    ("t", 1),
                    ("v", 1),
                    ("v", 2),
                ]
            ),
        )

    def test_adjust(self):
        changed = [
            ('unsafe extern "C" {', '       extern "C" {'),
            ('unsafe\nextern "C" {', '      \nextern "C" {'),
            ("65_537.. => 1,", "65_537   => 1,"),
            ("x @ 5.. if x > 0 => 1,", "x @ 5   if x > 0 => 1,"),
        ]
        for source, expected in changed:
            self.assertEqual(rust.adjust(source), expected)
        for same in ("unsafe fn a() {}", "unsafe { a() }", "for i in 0..n {}", "[a, ..] => 1,", "0..=9 => 1,"):
            self.assertEqual(rust.adjust(same), same)

    def test_parse_errors(self):
        for name, source in (("bad.rs", "fn a( { if (\n"), ("zero.rs", "fn a(){ foo(1 }\n")):
            with self.subTest(name), self.assertRaisesRegex(InputError, name):
                self.measure({name: source, "good.rs": "fn g() {}\n"})

    def test_empty_file(self):
        result = self.measure({"e.rs": "", "g.rs": "fn g() {}\n"})
        self.assertEqual(sorted(result.files), ["e.rs", "g.rs"])


if __name__ == "__main__":
    unittest.main()

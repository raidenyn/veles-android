import hashlib
import io
import json
import os
import pathlib
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
import zipfile

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import toolbox  # noqa: E402
from baseline import InputError  # noqa: E402

ROOT = FOLDER.parent.parent


def archive(kind, name, data=b"x"):
    out = io.BytesIO()
    if kind == "tar.gz":
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    else:
        with zipfile.ZipFile(out, "w") as zipped:
            zipped.writestr(name, data)
    return out.getvalue()


class Fixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = pathlib.Path(temp.name)
        self.fetched = []
        self.ran = []

    def box(self, platforms, content, platform_key="linux-x86_64", tool="t"):
        tools = {tool: {"version": "1", "platforms": platforms}}

        def fetch(url):
            self.fetched.append(url)
            return content[url]

        def run(argv):
            self.ran.append(argv)
            out = pathlib.Path(argv[argv.index("--root") + 1]) / "bin"
            out.mkdir(parents=True)
            (out / "rust-code-analysis-cli").write_bytes(b"built")

        return toolbox.Toolbox(tools, self.cache, platform_key, "cp314", fetch, run)

    def entry(self, url, content):
        return {"url": url, "sha256": hashlib.sha256(content).hexdigest()}


class InstallTest(Fixture):
    def test_install_and_locate(self):
        cases = {
            "https://h/biome-linux-x64": (b"binary", "linux-x86_64"),
            "https://h/rca.tar.gz": (archive("tar.gz", "rca"), "linux-x86_64"),
            "https://h/c.whl": (archive("zip", "complexipy/__init__.py"), "cp314-linux-x86_64"),
        }
        for url, (data, key) in cases.items():
            with self.subTest(url):
                tool = url.rsplit("/", 1)[1].split(".")[0]
                box = self.box({key: self.entry(url, data)}, {url: data}, tool=tool)
                path = box.install(tool)
                self.assertEqual(box.locate(tool), path)
                self.assertTrue(os.path.exists(path))
                if url.endswith("x64"):
                    self.assertTrue(os.access(path, os.X_OK))
                    self.assertEqual(box.install(tool), path)
        self.assertEqual(len(self.fetched), 3)

    def test_wrong_digest(self):
        url = "https://h/t"
        box = self.box({"linux-x86_64": {"url": url, "sha256": "0" * 64}}, {url: b"data"})
        with self.assertRaisesRegex(InputError, "0{64}") as caught:
            box.install("t")
        self.assertIn(hashlib.sha256(b"data").hexdigest(), str(caught.exception))
        self.assertEqual(list((self.cache / "t").glob("*")) if (self.cache / "t").exists() else [], [])

    def test_interrupted_install(self):
        url = "https://h/t"
        box = self.box({"linux-x86_64": self.entry(url, b"data")}, {url: b"data"})
        folder = box._folder("t")
        folder.mkdir(parents=True)
        (folder / "t").write_bytes(b"half")
        (folder.parent / ".tmp-left").mkdir()
        with self.assertRaises(InputError):
            box.locate("t")
        path = box.install("t")
        self.assertEqual(pathlib.Path(path).read_bytes(), b"data")

    def test_install_that_loses_a_race_uses_the_winner(self):
        url = "https://h/t"
        box = self.box({"linux-x86_64": self.entry(url, b"data")}, {url: b"data"})
        folder = box._folder("t")

        def lose(source, target):
            folder.mkdir(parents=True)
            (folder / toolbox.MARKER).write_text("", "utf-8")
            raise OSError("Directory not empty")

        with mock.patch.object(toolbox.os, "replace", lose):
            self.assertEqual(box.install("t"), box.locate("t"))

    def test_missing_tool_names_the_command(self):
        box = self.box({"linux-x86_64": {"url": "u", "sha256": "0"}}, {})
        with self.assertRaisesRegex(InputError, "python3 -I verify/complexity/cli.py install"):
            box.locate("t")
        self.assertEqual(self.fetched, [])

    def test_unsupported_platform(self):
        box = self.box({"linux-arm64": {"url": "u", "sha256": "0"}}, {})
        with self.assertRaisesRegex(InputError, "linux-x86_64.*t|t.*linux-x86_64"):
            box.install("t")

    def test_cargo_source(self):
        box = self.box({"macos-arm64": {"cargo": True}}, {}, "macos-arm64", "rust-code-analysis")
        path = box.install("rust-code-analysis")
        argv = self.ran[0]
        self.assertEqual(argv[:6], ["cargo", "install", "--locked", "--version", "1", "--root"])
        self.assertEqual(argv[7:], ["rust-code-analysis-cli"])
        self.assertEqual(pathlib.Path(path).read_bytes(), b"built")

    def test_unsafe_member(self):
        url = "https://h/t.tar.gz"
        data = archive("tar.gz", "../x")
        box = self.box({"linux-x86_64": self.entry(url, data)}, {url: data})
        with self.assertRaisesRegex(InputError, "\\.\\./x"):
            box.install("t")
        self.assertFalse((self.cache / "x").exists())


class PinTest(unittest.TestCase):
    def setUp(self):
        self.tools = json.loads((FOLDER / "tools.json").read_text("utf-8"))

    def test_detekt_pin(self):
        text = (ROOT / "android/gradle/libs.versions.toml").read_text("utf-8")
        toolbox.check_detekt_pin(self.tools, text)
        with self.assertRaisesRegex(InputError, "1\\.23\\.8") as caught:
            toolbox.check_detekt_pin(self.tools, 'detekt = "1.23.8"\n')
        self.assertIn("1.23.7", str(caught.exception))

    def test_every_pin_is_complete(self):
        for name, tool in self.tools.items():
            for key, pin in tool["platforms"].items():
                if pin.get("cargo"):
                    continue
                self.assertTrue(pin["url"].startswith("https://"), (name, key))
                self.assertRegex(pin["sha256"], "^[0-9a-f]{64}$")
        self.assertEqual(len(self.tools["complexipy"]["platforms"]), 20)


if __name__ == "__main__":
    unittest.main()

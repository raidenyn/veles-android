import io
import os
import tempfile
import unittest
from pathlib import Path

from otp27 import tools
from otp27.pins import Pins, load

from tests.fakes import Opener, Runner, archive, zip_bytes


class Folder(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name)


class Broken(io.BytesIO):
    def read(self, *args):
        raise OSError("disk full")


class FetchTest(Folder):
    DATA = zip_bytes("x86_64", {"bin/tool": (b"#!", 0o755), "data": (b"d", 0o644)}, {"bin/alias": "tool"})

    def test_unpacks_the_top_folder_and_keeps_modes_and_links(self):
        pinned = archive(self.DATA, unpack_to="system-images/a/x86_64")
        opener = Opener({pinned.url: self.DATA})
        target = tools.fetch(pinned, self.cache, opener)
        self.assertEqual(target, self.cache / "sdk/system-images/a/x86_64")
        self.assertTrue(os.access(target / "bin/tool", os.X_OK))
        self.assertFalse(os.access(target / "data", os.X_OK))
        self.assertEqual(os.readlink(target / "bin/alias"), "tool")

    def test_a_pinned_unpacked_archive_is_not_fetched_again(self):
        pinned = archive(self.DATA)
        opener = Opener({pinned.url: self.DATA})
        tools.fetch(pinned, self.cache, opener)
        tools.fetch(pinned, self.cache, opener)
        self.assertEqual(len(opener.opened), 1)

    def test_a_wrong_digest_leaves_nothing(self):
        pinned = archive(b"other")
        with self.assertRaises(tools.ToolError) as raised:
            tools.fetch(pinned, self.cache, Opener({pinned.url: self.DATA}))
        self.assertIn("SHA-256", str(raised.exception))
        self.assertEqual(list(self.cache.rglob("*.part")), [])
        self.assertFalse((self.cache / "downloads/tool.zip").exists())
        self.assertFalse((self.cache / "sdk/tool").exists())

    def test_a_failure_in_the_middle_leaves_no_file(self):
        pinned = archive(self.DATA)
        with self.assertRaises(tools.ToolError):
            tools.fetch(pinned, self.cache, lambda url: Broken(self.DATA))
        self.assertEqual([p for p in self.cache.rglob("*") if p.is_file()], [])

    def test_a_link_out_of_the_folder_is_refused(self):
        data = zip_bytes("t", {"a": (b"a", 0o644)}, {"bad": "../../outside"})
        pinned = archive(data)
        with self.assertRaises(tools.ToolError):
            tools.fetch(pinned, self.cache, Opener({pinned.url: data}))
        self.assertFalse((self.cache / "sdk/tool").exists())


class SetupTest(Folder):
    def setUp(self):
        super().setUp()
        self.data = zip_bytes("emulator", {"emulator": (b"e", 0o755)})
        pinned = archive(self.data, "emulator", "emulator")
        self.pins = Pins((pinned,), load().container_base, "0.0.236", 36)
        self.opener = Opener({pinned.url: self.data})

    def setup(self, accepted, run=None, kvm=lambda: 993):
        tools.setup(self.pins, self.cache, accepted, run or Runner(), self.opener, kvm=kvm)

    def test_without_the_licence_nothing_is_downloaded(self):
        with self.assertRaises(tools.ToolError) as raised:
            self.setup(False)
        self.assertIn("--accept-android-sdk-license", str(raised.exception))
        self.assertEqual(self.opener.opened, [])

    def test_the_licence_is_remembered(self):
        self.setup(True)
        self.setup(False)
        self.assertEqual(len(self.opener.opened), 1)

    def test_missing_or_refusing_docker_gives_a_reason(self):
        for answer in (FileNotFoundError("docker"), 1):
            run = Runner(lambda argv, answer=answer: answer)
            with self.subTest(answer=answer), self.assertRaises(tools.ToolError) as raised:
                self.setup(True, run)
            self.assertIn("docker", str(raised.exception).lower())
        self.assertEqual(self.opener.opened, [])

    def test_missing_kvm(self):
        with self.assertRaises(tools.ToolError):
            self.setup(True, kvm=lambda: tools.kvm_group(self.cache / "nothing"))

    def test_the_image_is_built_only_when_it_is_missing(self):
        missing = Runner(lambda argv: 1 if argv[1:3] == ["image", "inspect"] else 0)
        self.setup(True, missing)
        self.assertIn("build", [argv[1] for argv, _ in missing.calls])
        present = Runner()
        self.setup(True, present)
        self.assertNotIn("build", [argv[1] for argv, _ in present.calls])

    def test_require_ready_names_setup(self):
        with self.assertRaises(tools.ToolError) as raised:
            tools.require_ready(self.pins, self.cache, Runner(), kvm=lambda: 993)
        self.assertIn("harness.py setup", str(raised.exception))
        self.setup(True)
        tools.require_ready(self.pins, self.cache, Runner(), kvm=lambda: 993)


class ImageTest(unittest.TestCase):
    def test_tag_is_a_digest_and_base_matches_the_pins(self):
        self.assertRegex(tools.image_tag(), r"^veles-otp27:[0-9a-f]{12}$")
        dockerfile = (tools.ROOT / "container/Dockerfile").read_text()
        self.assertIn(f"FROM {load().container_base}", dockerfile)


class BuildTest(Folder):
    def built(self, *, without=None):
        paths = [tools.APK, "web-extension/rust-wasm/pkg/x.wasm", "web-extension/node_modules/vite/package.json"]
        for path in paths:
            if path != without:
                (self.cache / path).parent.mkdir(parents=True, exist_ok=True)
                (self.cache / path).write_text("x")

    def test_require_built_names_build(self):
        for missing in (tools.APK, "web-extension/rust-wasm/pkg/x.wasm",
                        "web-extension/node_modules/vite/package.json"):
            with self.subTest(missing=missing):
                self.built(without=missing)
                with self.assertRaises(tools.ToolError) as raised:
                    tools.require_built(self.cache)
                self.assertIn("harness.py build", str(raised.exception))
                for path in self.cache.rglob("*"):
                    if path.is_file():
                        path.unlink()

    def test_require_built_returns_the_apk(self):
        self.built()
        self.assertEqual(tools.require_built(self.cache), self.cache / tools.APK)

    def test_build_runs_the_three_steps_with_the_temporary_folder_in_the_cache(self):
        run = Runner()
        tools.build(self.cache / "repo", self.cache, run)
        self.assertEqual([argv for argv, _ in run.calls],
                         [["./gradlew", "assembleDebug"], ["./gradlew", "rustWasm"], ["npm", "ci"]])
        self.assertEqual([kwargs["cwd"] for _, kwargs in run.calls],
                         [self.cache / "repo/android", self.cache / "repo", self.cache / "repo/web-extension"])
        self.assertTrue(all(kwargs["env"]["TMPDIR"] == str(self.cache / "tmp") for _, kwargs in run.calls))

    def test_a_failed_build_step_is_reported(self):
        with self.assertRaises(tools.ToolError):
            tools.build(self.cache / "repo", self.cache, Runner(lambda argv: 1))

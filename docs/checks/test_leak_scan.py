"""Tests of the leak scan (OTP-20). The secrets here are made up."""
from __future__ import annotations

import base64
import contextlib
import gzip
import io
import json
import os
import sys
import tarfile
import tempfile
import unittest
import zipfile
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import leak_scan  # noqa: E402

PLANTED = "834012-planted"
PADDING = b"\x00\x01before "


def base64_at(offset, urlsafe=False):
    encode = base64.urlsafe_b64encode if urlsafe else base64.b64encode
    return encode(b"x" * offset + PLANTED.encode() + b"yz")


ENCODED = [
    ("utf-8", PLANTED.encode()),
    ("utf-16-le", PLANTED.encode("utf-16-le")),
    ("utf-16-be", PLANTED.encode("utf-16-be")),
    ("hex", PLANTED.encode().hex().encode()),
    ("hex", PLANTED.encode().hex().upper().encode()),
    ("base64", base64_at(0)),
    ("base64", base64_at(1)),
    ("base64", base64_at(2)),
]


def zipped(data):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("inner/capture.bin", data)
    return buffer.getvalue()


def tarred(data):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        info = tarfile.TarInfo("apps/capture.bin")
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def android_backup(data, compressed=b"1"):
    body = tarred(data)
    if compressed == b"1":
        body = zlib.compress(body)
    return b"ANDROID BACKUP\n5\n" + compressed + b"\nnone\n" + body


class ScanTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name

    def path(self, name):
        return os.path.join(self.root, *name.split("/"))

    def write(self, name, data):
        path = self.path(name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as handle:
            handle.write(data)
        return path

    def forms_found(self, data):
        path = self.write("capture.bin", data)
        return [hit.form for hit in leak_scan.scan([PLANTED], [path])]

    def test_each_form_is_found_in_a_binary_file(self):
        for form, encoded in ENCODED:
            self.assertEqual(self.forms_found(PADDING + encoded + b"\xff\xfe"), [form], (form, encoded))
        self.assertIn("base64", self.forms_found(base64_at(1, urlsafe=True)))

    def test_archives_are_opened(self):
        data = PADDING + PLANTED.encode()
        for archive in (
            zipped(data),
            gzip.compress(data),
            tarred(data),
            gzip.compress(tarred(data)),
            android_backup(data),
            android_backup(data, b"0"),
            zipped(gzip.compress(data)),
        ):
            self.assertIn("utf-8", self.forms_found(archive), archive[:16])

    def test_clean_folder_passes(self):
        self.write("folder/one.log", b"nothing here")
        self.write("folder/deep/empty", b"")
        self.assertEqual(leak_scan.scan([PLANTED], [self.path("folder")]), [])

    def test_hit_names_the_file_and_the_secret_index(self):
        self.write("folder/deep/two.log", PLANTED.encode())
        hits = leak_scan.scan(["absent-value", PLANTED], [self.path("folder")])
        self.assertEqual([(os.path.basename(hit.path), hit.form, hit.index) for hit in hits], [("two.log", "utf-8", 1)])

    def test_missing_or_empty_capture_fails(self):
        os.mkdir(self.path("bare"))
        self.write("blank/empty", b"")
        for name in ("absent", "bare", "blank", "blank/empty"):
            with self.assertRaises(leak_scan.ScanError, msg=name):
                leak_scan.scan([PLANTED], [self.path(name)])
        with self.assertRaises(leak_scan.ScanError):
            leak_scan.scan([PLANTED], [])

    def test_short_or_no_secret_fails(self):
        path = self.write("capture.bin", b"data")
        for secrets in (["abc"], [], [PLANTED, 12345], "834012"):
            with self.assertRaises(leak_scan.ScanError, msg=secrets):
                leak_scan.scan(secrets, [path])

    def test_unreadable_capture_fails(self):
        broken = [
            gzip.compress(b"data" * 100)[:-12],
            zipped(b"data" * 100)[:40],
            b"ANDROID BACKUP\n5\n1\nAES-256\nbytes",
            b"ANDROID BACKUP\n5\n1\nnone\nnot zlib",
        ]
        for data in broken:
            path = self.write("broken.bin", data)
            with self.assertRaises(leak_scan.ScanError, msg=data[:16]):
                leak_scan.scan([PLANTED], [path])


class MainTest(unittest.TestCase):
    def run_main(self, secrets, content):
        with tempfile.TemporaryDirectory() as folder:
            secrets_path = os.path.join(folder, "secrets.json")
            with open(secrets_path, "w", encoding="utf-8") as handle:
                json.dump(secrets, handle)
            capture = os.path.join(folder, PLANTED + ".log")
            with open(capture, "wb") as handle:
                handle.write(content)
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                code = leak_scan.main([secrets_path, capture])
        return code, output.getvalue()

    def test_output_never_holds_the_value(self):
        code, output = self.run_main([PLANTED], PLANTED.encode())
        self.assertEqual(code, 1)
        self.assertIn("secret #0 as utf-8", output)
        self.assertNotIn(PLANTED, output)

    def test_clean_and_failed_runs(self):
        self.assertEqual(self.run_main([PLANTED], b"nothing")[0], 0)
        self.assertEqual(self.run_main(["abc"], b"nothing")[0], 1)
        self.assertEqual(self.run_main([PLANTED], b"")[0], 1)

    def test_self_test(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(leak_scan.main(["--self-test"]), 0)
        self.assertIn("self-test: pass", output.getvalue())


if __name__ == "__main__":
    unittest.main()

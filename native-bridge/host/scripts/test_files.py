import hashlib
import os
import tempfile
import unittest
from pathlib import Path

from accdrv import files
from accdrv.errors import Blocked

DATA = b"a\nb\r\nc\x1a\x00d" * 3


def chunked(sizes):
    it = iter(sizes)

    def write(fd, data):
        return os.write(fd, data[: next(it, 7)])
    return write


class WriteNewTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.path = Path(d.name) / "f"

    def test_short_writes_store_the_whole_file_byte_for_byte(self):
        sha = files.write_new(self.path, DATA, os_write=chunked([1, 7]))
        self.assertEqual(self.path.read_bytes(), DATA)
        self.assertEqual(sha, hashlib.sha256(DATA).hexdigest())

    def test_a_write_of_zero_bytes_is_blocked(self):
        with self.assertRaises(Blocked):
            files.write_new(self.path, DATA, os_write=lambda fd, data: 0)

    def test_an_existing_file_is_not_touched(self):
        self.path.write_bytes(b"old")
        with self.assertRaises(FileExistsError):
            files.write_new(self.path, DATA)
        self.assertEqual(self.path.read_bytes(), b"old")

    @unittest.skipUnless(hasattr(os, "symlink") and os.name == "posix", "needs symlinks")
    def test_a_link_at_the_path_is_refused(self):
        target = self.path.with_name("target")
        os.symlink(target, self.path)
        with self.assertRaises(FileExistsError):
            files.write_new(self.path, DATA)
        self.assertFalse(target.exists())

    def test_a_file_changed_before_the_read_back_is_blocked(self):
        with self.assertRaises(Blocked):
            files.write_new(self.path, DATA, before_read_back=lambda: self.path.write_bytes(b"other"))


if __name__ == "__main__":
    unittest.main()

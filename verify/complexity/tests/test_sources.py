import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import baseline  # noqa: E402
import sources
from baseline import InputError  # noqa: E402

ENV = dict(
    os.environ,
    GIT_AUTHOR_NAME="t",
    GIT_AUTHOR_EMAIL="t@example.invalid",
    GIT_COMMITTER_NAME="t",
    GIT_COMMITTER_EMAIL="t@example.invalid",
    GIT_CONFIG_GLOBAL=os.devnull,
    GIT_CONFIG_SYSTEM=os.devnull,
)


class RepoFixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = pathlib.Path(temp.name)
        self.git("init", "-q", "-b", "work")
        self.write(".gitignore", "ignored/\n")
        self.write("keep.py", "x = 1\n")
        self.write("old.py", "def f():\n    return 1\n")
        self.commit("base")
        self.git("update-ref", "refs/remotes/origin/master", "HEAD")
        self.repo = sources.Repo(self.root, baseline.load_config(FOLDER))

    def git(self, *arguments):
        return subprocess.run(
            ["git", "-C", str(self.root)] + list(arguments), env=ENV, check=True, stdout=subprocess.PIPE
        ).stdout.decode()

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(text.encode("utf-8"))

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)


class SourcesTest(RepoFixture):
    def test_changed(self):
        self.write("staged.py", "a\n")
        self.git("add", "staged.py")
        self.write("keep.py", "x = 2\n")
        self.write("untracked.py", "b\n")
        self.write("ignored/i.py", "c\n")
        changed = self.repo.changed(self.repo.merge_base())
        self.assertEqual(sorted(changed), ["keep.py", "staged.py", "untracked.py"])

    def test_deleted_on_disk(self):
        (self.root / "keep.py").unlink()
        self.assertIn("keep.py", self.repo.changed(self.repo.merge_base()))
        self.assertNotIn("keep.py", self.repo.files())

    def test_rename(self):
        self.git("mv", "old.py", "new.py")
        self.assertEqual(sorted(self.repo.changed(self.repo.merge_base())), ["new.py", "old.py"])

    def test_master_ahead(self):
        branch = self.git("rev-parse", "HEAD").strip()
        self.write("master-only.py", "m\n")
        self.commit("master")
        self.git("update-ref", "refs/remotes/origin/master", "HEAD")
        self.git("reset", "-q", "--hard", branch)
        self.assertEqual(self.repo.merge_base(), branch)
        self.assertEqual(self.repo.changed(self.repo.merge_base()), [])

    def test_no_base(self):
        self.git("update-ref", "-d", "refs/remotes/origin/master")
        self.assertIsNone(self.repo.merge_base())
        self.git("checkout", "-q", "--orphan", "other")
        self.commit("unrelated")
        self.git("update-ref", "refs/remotes/origin/master", "HEAD")
        self.git("checkout", "-q", "work")
        self.assertIsNone(self.repo.merge_base())

    def test_odd_names_and_links(self):
        self.write('a b \u00e9 "q".py', "x\n")
        os.symlink("keep.py", str(self.root / "link.py"))
        self.commit("names")
        files = self.repo.files()
        self.assertIn('a b \u00e9 "q".py', files)
        self.assertNotIn("link.py", files)
        head = self.git("rev-parse", "HEAD").strip()
        self.assertIn('a b \u00e9 "q".py', self.repo.files_at(head))
        self.assertNotIn("link.py", self.repo.files_at(head))

    def test_read_at_exact_bytes(self):
        self.write("c.py", "a\r\nb\r\n")
        self.commit("crlf")
        head = self.git("rev-parse", "HEAD").strip()
        self.assertEqual(self.repo.read_at(head, ["c.py", "absent.py"]), {"c.py": b"a\r\nb\r\n"})
        self.assertEqual(self.repo.read("c.py"), b"a\r\nb\r\n")

    def test_stage(self):
        with tempfile.TemporaryDirectory() as folder:
            sources.stage(pathlib.Path(folder), "head", {"a/b.py": b"z"})
            self.assertEqual((pathlib.Path(folder) / "head/a/b.py").read_bytes(), b"z")

    def test_stage_stays_inside_its_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            for path in ("/etc/hosts", "../up.py", "a/../../up.py"):
                with self.subTest(path=path), self.assertRaises(InputError):
                    sources.stage(pathlib.Path(folder), "head", {path: b"z"})


if __name__ == "__main__":
    unittest.main()

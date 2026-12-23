"""Tests of scripts/checkout.py: checkout discovery and the bounded file lock."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, SCRIPTS)

from checkout import (  # noqa: E402
    CheckoutError,
    FileLock,
    LOCK_RETRY_SECONDS,
    LockTimeout,
    discover_checkout,
)


def no_sleep(seconds):
    return None


class IsolatedGitTest(unittest.TestCase):
    """Runs git in a temporary directory that no developer configuration can influence."""

    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="veles-checkout-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        config = os.path.join(self.tmp, "gitconfig-empty")
        with open(config, "w", encoding="utf-8"):
            pass
        patcher = mock.patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": config, "GIT_CONFIG_NOSYSTEM": "1"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def make_dir(self, *parts):
        path = os.path.join(self.tmp, *parts)
        os.makedirs(path, exist_ok=True)
        return path

    def make_checkout(self, name):
        root = self.make_dir(name)
        subprocess.run(["git", "init", "-q", root], check=True)
        self.make_dir(name, ".agents", "hooked-rules")
        return root


class DiscoverCheckoutTest(IsolatedGitTest):
    def test_inside_checkout(self):
        root = self.make_checkout("repo")
        result = discover_checkout(self.make_dir("repo", "a", "b"))
        self.assertEqual(result, (root, os.path.join(root, ".git")))
        self.assertTrue(os.path.isabs(result[1]))

    def test_common_dir_of_linked_worktree(self):
        root = self.make_checkout("repo")
        subprocess.run(
            ["git", "-C", root, "-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q",
             "--allow-empty", "-m", "init"],
            check=True,
        )
        linked = os.path.join(self.tmp, "linked")
        subprocess.run(["git", "-C", root, "worktree", "add", "-q", "-b", "b", linked], check=True)
        self.make_dir("linked", ".agents", "hooked-rules")
        self.assertEqual(discover_checkout(linked), (linked, os.path.join(root, ".git")))

    def test_checkout_without_hooked_rules_is_none(self):
        root = self.make_dir("repo")
        subprocess.run(["git", "init", "-q", root], check=True)
        self.assertIsNone(discover_checkout(root))

    def test_genuine_non_checkout_is_none(self):
        plain_dir = self.make_dir("plain-dir", ".agents", "hooked-rules")
        with mock.patch.dict(os.environ, {"GIT_CEILING_DIRECTORIES": self.tmp}):
            self.assertIsNone(discover_checkout(plain_dir))

    def test_localized_git_still_reads_as_non_checkout(self):
        plain_dir = self.make_dir("plain-dir")
        with mock.patch.dict(os.environ, {"GIT_CEILING_DIRECTORIES": self.tmp, "LANG": "de_DE.UTF-8",
                                          "LC_ALL": "de_DE.UTF-8", "LANGUAGE": "de"}):
            self.assertIsNone(discover_checkout(plain_dir))

    def test_git_metadata_directory_is_none(self):
        root = self.make_checkout("repo")
        self.assertIsNone(discover_checkout(os.path.join(root, ".git", "refs")))

    def test_inherited_git_selection_variables_are_ignored(self):
        other = self.make_checkout("other")
        right = self.make_checkout("right")
        outside = self.make_dir("outside")
        with mock.patch.dict(os.environ, {
            "GIT_DIR": os.path.join(other, ".git"),
            "GIT_WORK_TREE": other,
            "GIT_COMMON_DIR": os.path.join(other, ".git"),
        }):
            self.assertIsNone(discover_checkout(outside))
            self.assertEqual(discover_checkout(right), (right, os.path.join(right, ".git")))

    def test_missing_or_bad_cwd_is_an_error(self):
        # The last one quotes a diagnostic in its path, which must not pass for the diagnostic.
        for cwd in (os.path.join(self.tmp, "does-not-exist"), "", None, self.tmp + "\0",
                    os.path.join(self.tmp, "missing", "not a git repository")):
            with self.subTest(cwd=cwd):
                with self.assertRaises(CheckoutError):
                    discover_checkout(cwd)

    def test_missing_or_hanging_git_is_an_error(self):
        for error in (FileNotFoundError("git"), subprocess.TimeoutExpired(["git"], 5)):
            with mock.patch("checkout.subprocess.run", side_effect=error):
                with self.assertRaises(CheckoutError):
                    discover_checkout(self.tmp)

    def test_diagnostic_must_start_the_first_line(self):
        root = self.make_checkout("repo")
        for stderr in (b"warning: x\nfatal: not a git repository\n",
                       b"error: fatal: not a git repository\n",
                       b"fatal: detected dubious ownership\n",
                       b"fatal: cannot change to 'fatal: not a git repository': No such file\n"):
            failed = subprocess.CompletedProcess(["git"], 128, b"", stderr)
            with mock.patch("checkout.subprocess.run", return_value=failed):
                with self.assertRaises(CheckoutError, msg=stderr):
                    discover_checkout(root)
        for stderr in (b"fatal: not a git repository (or any parent up to mount point /)\n",
                       b"fatal: this operation must be run in a work tree\n"):
            failed = subprocess.CompletedProcess(["git"], 128, b"", stderr)
            with mock.patch("checkout.subprocess.run", return_value=failed):
                self.assertIsNone(discover_checkout(root), stderr)


class FileLockTest(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="veles-checkout-lock-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, "x.lock")

    def test_exclusive_and_reusable(self):
        with FileLock(self.path, no_sleep, 1):
            with self.assertRaises(LockTimeout):
                FileLock(self.path, no_sleep, 1).__enter__()
        with FileLock(self.path, no_sleep, 1):
            pass

    def test_sleeps_only_between_tries(self):
        waits = []
        with FileLock(self.path, no_sleep, 1):
            with self.assertRaises(LockTimeout):
                FileLock(self.path, waits.append, 3).__enter__()
        self.assertEqual(waits, [LOCK_RETRY_SECONDS] * 2)

    def test_creates_missing_directory(self):
        nested = os.path.join(self.tmp, "a", "b", "x.lock")
        with FileLock(nested, no_sleep, 1):
            self.assertTrue(os.path.exists(nested))


if __name__ == "__main__":
    unittest.main()

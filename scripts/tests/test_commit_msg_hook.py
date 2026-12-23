"""The commit-msg hook must run on Node alone, without Python, and say so when Node is missing or old."""
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
HOOK = PROJECT / ".githooks" / "commit-msg"


@unittest.skipUnless(shutil.which("sh") and shutil.which("git"), "needs sh and git")
class CommitMsgHookTest(unittest.TestCase):
    def run_hook(self, node, message="fix: a thing\n"):
        """Run the hook with only git and ``node`` ("real", "old" or None) on PATH."""
        tmp = Path(tempfile.mkdtemp(prefix="veles-hook-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        bin_dir = tmp / "bin"
        bin_dir.mkdir()
        (bin_dir / "git").symlink_to(shutil.which("git"))
        if node == "real":
            real = shutil.which("node")
            self.assertIsNotNone(real, "these tests need Node 24 or newer on PATH")
            (bin_dir / "node").symlink_to(real)
        elif node == "old":
            # A stand-in for Node 22: the hook's version probe exits 1 on it, and it can run nothing.
            shim = bin_dir / "node"
            shim.write_text("#!/bin/sh\nexit 1\n")
            shim.chmod(0o755)
        for name in ("python3", "python", "py"):
            self.assertIsNone(shutil.which(name, path=str(bin_dir)))
        msg = tmp / "msg"
        msg.write_text(message)
        return subprocess.run(
            [shutil.which("sh"), str(HOOK), str(msg)],
            cwd=str(PROJECT), env={"PATH": str(bin_dir), "HOME": str(tmp)},
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True,
        )

    def test_accepts_a_valid_message_without_python(self):
        result = self.run_hook("real")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_rejects_a_bad_message_without_python(self):
        for message in ("wip\n", "not conventional\n", "feat(protocol): v2\n\nBREAKING CHANGE: x\n"):
            with self.subTest(message=message):
                result = self.run_hook("real", message)
                self.assertEqual(result.returncode, 1)
                self.assertNotIn("Node 24", result.stderr)

    def test_accepts_git_generated_messages(self):
        for message in ("Merge branch 'x'\n", 'Revert "feat: a"\n', "fixup! feat: a\n", "squash! feat: a\n",
                        "amend! feat: a\n"):
            with self.subTest(message=message):
                self.assertEqual(self.run_hook("real", message).returncode, 0)

    def test_missing_or_old_node_gives_a_clear_message(self):
        for node in (None, "old"):
            with self.subTest(node=node):
                result = self.run_hook(node)
                self.assertEqual(result.returncode, 1)
                self.assertIn("Node 24 or newer", result.stderr)
                self.assertIn("--no-verify", result.stderr)

    def test_real_commits_in_a_linked_worktree(self):
        # git passes a relative message path in a main checkout and an absolute one in a worktree.
        tmp = Path(tempfile.mkdtemp(prefix="veles-hook-repo-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        main, linked = tmp / "main", tmp / "linked"
        env = dict(os.environ, HOME=str(tmp), GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        for name in ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"):
            env.pop(name, None)

        def git(cwd, *args):
            return subprocess.run(
                ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid"] + list(args),
                cwd=str(cwd), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

        main.mkdir()
        (main / ".githooks").mkdir()
        shutil.copy2(str(HOOK), str(main / ".githooks" / "commit-msg"))
        shutil.copytree(str(PROJECT / ".agents" / "harness" / "commits"),
                        str(main / ".agents" / "harness" / "commits"))
        shutil.copy2(str(PROJECT / ".agents" / "harness.json"), str(main / ".agents" / "harness.json"))
        git(main, "init", "-q")
        git(main, "config", "core.hooksPath", ".githooks")
        git(main, "add", "-A")
        self.assertEqual(git(main, "commit", "-q", "-m", "chore: a").returncode, 0)
        self.assertEqual(git(main, "worktree", "add", "-q", str(linked)).returncode, 0)
        for cwd in (main, linked):
            with self.subTest(cwd=cwd.name):
                self.assertNotEqual(git(cwd, "commit", "--allow-empty", "-m", "wip").returncode, 0)
                result = git(cwd, "commit", "--allow-empty", "-m", "fix: b")
                self.assertEqual(result.returncode, 0, result.stdout)

    def test_version_probe_needs_major_24(self):
        # The hook's own probe, run by the real Node with a stubbed version.
        probe = re.search(r"^ok='(.*)'$", HOOK.read_text(), re.M).group(1)
        for version, code in (("22.1.0", 1), ("23.11.0", 1), ("24.0.0", 0), ("26.8.1", 0)):
            with self.subTest(version=version):
                stub = "Object.defineProperty(process, 'versions', {value: {node: '%s'}});" % version
                self.assertEqual(subprocess.run(["node", "-e", stub + probe]).returncode, code)


if __name__ == "__main__":
    unittest.main()

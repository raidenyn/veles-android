"""veles's commit rules: the harness `commits` tool judged against the real `.agents/harness.json`.

`--file` is the commit-msg hook's mode, `--title` is the mode of `pr-title` and `commit-guard`.
"""
import os
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLI = os.path.join(REPO, ".agents", "harness", "commits", "cli.mjs")
SCISSORS = "# ------------------------ >8 ------------------------"
SUFFIX = " (#123)"

# (message, expected fragment of the reason) for messages both modes judge alike; None = accepted.
BOTH = (
    ("feat(android): add auto-copy toggle", None),
    ("fix(native-bridge/host): a", None),
    ("fix: a\n\nbody", None),
    ("fix: a\r\n\r\nbody\r\n", None),
    ("fix: a\r\n\r\nbody\r\n# Please enter the commit message\r\n", None),
    ("feat(protocol)!: v2\n\nBREAKING CHANGE: x", None),
    ("fix: " + "x" * 95, None),
    ("fix: " + "x" * 95 + SUFFIX, None),
    ("feat: a (#12)", None),
    ("feat: " + "\u00e9" * 94, None),
    ("feat: " + "\U0001f600" * 94, None),
    ("feat: " + "\u00e9" * 95, "101"),
    ("--repo x", "type"),
    ("--help", "type"),
    ("OTP-26: add auto-copy toggle", "type"),
    ("Update installer (#12)", "type"),
    ("fix(Android): a", ""),
    ("fix: ", ""),
    ("feat: (#12)", ""),
    ("fix: a\nbody", "blank"),
    ("feat(protocol): v2\n\nBREAKING CHANGE: x", "!"),
    ("feat(protocol): v2\n\nBREAKING-CHANGE: x", "!"),
    ("feat: a\r\n\r\nBREAKING CHANGE: x\r\n", "!"),
    ("fix: " + "x" * 96, "101"),
    ("fix: " + "x" * 96 + SUFFIX, "101"),
    ("fix: " + "x" * 95 + " (#1)" + SUFFIX, "105"),
    ('Reapply "feat: a"', ""),
)
# Accepted by the hook, rejected in CI: the agreed difference between the two modes.
HOOK_ONLY = (
    "Merge branch 'x'", 'Revert "feat: a"', "fixup! feat: a", "squash! feat: a", "amend! feat: a",
    "", "# only a comment\n", "\nfix: a", "# note\nfix: a",
    "feat: a\n\n" + SCISSORS + "\nBREAKING CHANGE: x",
)
HOOK_REJECTS = ("\n\nwip", "# note\nwip")


def lint(mode, message):
    """(exit code, output) of one `lint` run."""
    argv = ["node", CLI, "lint"]
    if mode == "title":
        return _run(argv + ["--title", message])
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "MSG")
        with open(path, "wb") as handle:
            handle.write(message.encode("utf-8"))
        return _run(argv + ["--file", path])


def _run(argv):
    # The file mode reads git's core.commentChar: keep the developer's own git settings out.
    env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    result = subprocess.run(argv, cwd=REPO, env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, universal_newlines=True)
    return result.returncode, result.stdout


class CommitSettingsTest(unittest.TestCase):
    def results(self, cases):
        """Run (mode, message) cases a few at a time: each starts a Node process."""
        with ThreadPoolExecutor(4) as pool:
            return list(zip(cases, pool.map(lambda case: lint(*case), cases)))

    def test_both_modes_agree_on_ordinary_messages(self):
        for mode in ("file", "title"):
            cases = [(mode, message) for message, _ in BOTH]
            for ((_, message), (code, output)), (_, reason) in zip(self.results(cases), BOTH):
                with self.subTest(mode=mode, message=message):
                    self.assertEqual(code, 0 if reason is None else 1, output)
                    if reason:
                        self.assertIn(reason, output)

    def test_every_rejection_gives_a_reason(self):
        code, output = lint("title", "nope")
        self.assertEqual(code, 1)
        self.assertTrue(output.strip())

    def test_the_hook_is_more_lenient_than_ci(self):
        for mode, expected in (("file", 0), ("title", 1)):
            for (_, message), (code, output) in self.results([(mode, m) for m in HOOK_ONLY]):
                with self.subTest(mode=mode, message=message):
                    self.assertEqual(code, expected, output)

    def test_the_hook_still_judges_what_is_left(self):
        for (_, message), (code, output) in self.results([("file", m) for m in HOOK_REJECTS]):
            with self.subTest(message=message):
                self.assertEqual(code, 1, output)

    def test_no_input_is_a_usage_error(self):
        self.assertEqual(_run(["node", CLI, "lint"])[0], 2)


if __name__ == "__main__":
    unittest.main()

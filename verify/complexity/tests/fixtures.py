"""A temporary repository and a fake measurer that reads scores from `# name score` comments."""
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import baseline  # noqa: E402
import cli  # noqa: E402
import measure  # noqa: E402
from baseline import Entry, Exemption  # noqa: E402
from ratchet import Score  # noqa: E402

BASELINE = "verify/complexity/baseline.tsv"
CONFIG = baseline.load_config(FOLDER)
TOOLS = json.loads((FOLDER / "tools.json").read_text("utf-8"))
SETUP = baseline.setup_line(CONFIG, TOOLS)
ENV = dict(
    os.environ,
    GIT_AUTHOR_NAME="t",
    GIT_AUTHOR_EMAIL="t@example.invalid",
    GIT_COMMITTER_NAME="t",
    GIT_COMMITTER_EMAIL="t@example.invalid",
    GIT_CONFIG_GLOBAL=os.devnull,
    GIT_CONFIG_SYSTEM=os.devnull,
)


def code(**functions):
    return "".join("# {} {}\n".format(name, score) for name, score in functions.items())


def _scores(contents):
    for path, data in contents.items():
        for number, line in enumerate(data.decode("utf-8").splitlines(), 1):
            match = re.match(r"# (\S+) (\d+)$", line)
            if match:
                yield Score(path, match.group(1), int(match.group(2)), number)


class Fake:
    def __init__(self, factor=0):
        self.calls, self.factor = [], factor

    def __call__(self, head, base, config, box, run, named):
        self.calls.append((dict(head), dict(base), set(named)))
        exemptions = [Exemption(p, 1, "# exempt") for p, d in head.items() if b"# exempt" in d]
        return measure.Measured(list(_scores(head)), list(_scores(base)), exemptions)


class CliFixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = pathlib.Path(temp.name)
        self.git("init", "-q", "-b", "work")
        self.lines = []
        self.fake = Fake()
        self.now = 0.0

    def git(self, *arguments):
        return subprocess.run(
            ["git", "-C", str(self.root)] + list(arguments), env=ENV, check=True, stdout=subprocess.PIPE
        ).stdout.decode()

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, "utf-8")

    def write_baseline(self, entries, setup=SETUP):
        self.write(BASELINE, baseline.render(setup, [Entry(*e) for e in entries]))

    def base(self, sources, entries=None, setup=SETUP):
        """Commit `sources` (and a baseline) as origin/master."""
        for path, text in sources.items():
            self.write(path, text)
        if entries is not None:
            self.write_baseline(entries, setup)
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "base")
        self.git("update-ref", "refs/remotes/origin/master", "HEAD")

    def run_cli(self, *arguments, **options):
        self.lines = []
        services = cli.Services(None, options.get("clock", lambda: self.now), options.get("measure", self.fake))
        return cli.main(list(arguments), ENV, self.lines.append, self.root, services)

    @property
    def output(self):
        return "\n".join(self.lines)

    def assertOutput(self, pattern):
        self.assertRegex(self.output, pattern)

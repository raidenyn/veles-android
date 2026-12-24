"""The real pinned tools for the adapter suites; a missing tool fails with the install command."""
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

FOLDER = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FOLDER))

import toolbox  # noqa: E402


def run(argv, stdin=None):
    process = subprocess.run(argv, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return process.returncode, process.stdout.decode("utf-8", "replace"), process.stderr.decode("utf-8", "replace")


class ToolTest(unittest.TestCase):
    """`measure(sources)` writes `{path: text}` to a staging folder and runs `adapter` on it."""

    adapter = None

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = pathlib.Path(temp.name)
        self.box = toolbox.real_toolbox(FOLDER, os.environ)

    def write(self, sources):
        for path, text in sources.items():
            target = self.folder / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(text.encode("utf-8"))

    def measure(self, sources, named=None, run=run):
        self.write(sources)
        return self.adapter.measure(self.folder, sorted(sources), self.box, run, set(named or sources))

    def named(self, result):
        return sorted((s.name, s.score) for s in result.scores)

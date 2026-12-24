"""Run the languages at the same time under one deadline and join their results (design D3, D12)."""
import functools
import os
import signal
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import List, NamedTuple

import kotlin
import python_lang
import rust
import script
import sources
from baseline import Exemption, InputError

Measured = NamedTuple("Measured", [("head", list), ("base", list), ("exemptions", List[Exemption])])


class Deadline:
    def __init__(self, seconds, clock=time.monotonic):
        self.seconds = seconds
        self.clock = clock
        self.end = clock() + seconds

    def expired(self):
        return InputError("time limit of {} s reached".format(self.seconds))

    def left(self) -> float:
        rest = self.end - self.clock()
        if rest <= 0:
            raise self.expired()
        return rest


def runner(deadline, popen=subprocess.Popen, killpg=os.killpg):
    """A `run(argv, stdin=None) -> (code, stdout, stderr)` that stops at the deadline."""

    def run(argv, stdin=None):
        timeout = deadline.left()
        try:
            process = popen(
                argv,
                stdin=subprocess.DEVNULL if stdin is None else subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,
            )
        except OSError as error:
            raise InputError("cannot start {}: {}".format(argv[0], error))
        try:
            out, err = process.communicate(input=stdin, timeout=timeout)
        except subprocess.TimeoutExpired:
            killpg(process.pid, signal.SIGKILL)
            process.communicate()
            raise deadline.expired()
        return process.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")

    return run


def adapters_for(config):
    return {
        "kotlin": kotlin.measure,
        "script": functools.partial(script.measure, limit=config.limit),
        "python": python_lang.measure,
        "rust": rust.measure,
    }


def _staged(head, base, named):
    """The files of each tree; a base file equal to the head file is not measured twice."""
    changed = {path: data for path, data in base.items() if head.get(path) != data}
    names = ["head/" + p for p in head if p in named] + ["base/" + p for p in changed if p in named]
    return {"head": head, "base": changed}, set(names)


def _groups(config, trees):
    groups = {}
    for tree, contents in trees.items():
        for path in contents:
            groups.setdefault(config.language(path), []).append(tree + "/" + path)
    return {language: sorted(files) for language, files in groups.items()}


def _checked(language, files, result):
    missing = sorted(set(files) - set(result.files))
    if missing:
        raise InputError("{} did not account for {}".format(language, ", ".join(missing[:5])))
    return result


def _run_all(groups, adapters, folder, box, run, named):
    def one(language):
        files = groups[language]
        return _checked(language, files, adapters[language](folder, files, box, run, named & set(files)))

    results, errors = [], []
    with ThreadPoolExecutor(max_workers=len(groups)) as pool:
        for future in [pool.submit(one, language) for language in sorted(groups)]:
            try:
                results.append(future.result())
            except InputError as error:
                errors.append(str(error))
    if errors:
        raise InputError("; ".join(errors))
    return results


def _split(results, unchanged):
    head, base, exemptions = [], [], []
    for result in results:
        for score in result.scores:
            tree, _, path = score.path.partition("/")
            (head if tree == "head" else base).append(score._replace(path=path))
        for item in result.exemptions:
            tree, _, path = item.path.partition("/")
            if tree == "head":
                exemptions.append(item._replace(path=path))
    base += [score for score in head if score.path in unchanged]
    return Measured(head, base, exemptions)


def measure_all(head, base, config, box, run, named, adapters=None) -> Measured:
    """`head` and `base` map a path to its bytes; `named` are the paths whose functions need names."""
    trees, staged_names = _staged(head, base, named)
    groups = _groups(config, trees)
    if not groups:
        return Measured([], [], [])
    adapters = adapters_for(config) if adapters is None else adapters
    with tempfile.TemporaryDirectory(prefix="veles-complexity-") as temp:
        folder = Path(temp).resolve()
        for tree, contents in trees.items():
            sources.stage(folder, tree, contents)
        results = _run_all(groups, adapters, folder, box, run, staged_names)
    unchanged = {path for path, data in base.items() if head.get(path) == data}
    return _split(results, unchanged)

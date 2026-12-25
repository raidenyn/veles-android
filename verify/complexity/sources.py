"""Files in scope, what changed, and the staging copy (design D3 and D10)."""
import os
import subprocess
from pathlib import Path
from typing import Dict, List, Optional

from baseline import InputError

_REGULAR = ("100644", "100755")


class Repo:
    def __init__(self, root, config):
        self.root = root
        self.config = config

    def _git(self, *arguments, **options):
        allow = options.pop("allow_failure", False)
        process = subprocess.run(
            ["git", "-C", str(self.root)] + list(arguments),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            **options
        )
        if process.returncode and not allow:
            message = process.stderr.decode("utf-8", "replace").strip()
            raise InputError("git {} failed: {}".format(arguments[0], message))
        return process

    def _names(self, *arguments):
        out = self._git(*arguments).stdout.decode("utf-8", "surrogateescape")
        return [name for name in out.split("\0") if name]

    def merge_base(self, ref="origin/master") -> Optional[str]:
        process = self._git("merge-base", ref, "HEAD", allow_failure=True)
        return process.stdout.decode().strip() if process.returncode == 0 else None

    def files(self) -> List[str]:
        """In scope: tracked or untracked and not ignored, a regular file that exists."""
        names = self._names("ls-files", "-z", "--cached", "--others", "--exclude-standard")
        return sorted(name for name in set(names) if self.measured(name))

    def measured(self, name):
        path = self.root / name
        return self.config.language(name) is not None and path.is_file() and not path.is_symlink()

    def changed(self, base) -> List[str]:
        names = self._names("diff", "--name-only", "--no-renames", "-z", base)
        names += self._names("ls-files", "-z", "--others", "--exclude-standard")
        return sorted(set(names))

    def files_at(self, commit) -> List[str]:
        found = []
        for line in self._names("ls-tree", "-r", "-z", "--full-tree", commit):
            meta, name = line.split("\t", 1)
            if meta.split()[0] in _REGULAR and self.config.language(name) is not None:
                found.append(name)
        return found

    def read(self, path) -> bytes:
        try:
            return (self.root / path).read_bytes()
        except OSError as error:
            raise InputError("cannot read {}: {}".format(path, error))

    def read_at(self, commit, paths) -> Dict[str, bytes]:
        request = "".join("{}:{}\n".format(commit, path) for path in paths)
        output = self._git("cat-file", "--batch", input=request.encode("utf-8", "surrogateescape")).stdout
        found, position = {}, 0
        for path in paths:
            end = output.index(b"\n", position)
            header = output[position:end].split()
            position = end + 1
            if header[-1] != b"missing":
                size = int(header[-1])
                found[path] = output[position : position + size]
                position += size + 1
        return found


def stage(folder, tree, contents):
    """Write `folder/<tree>/<path>` for every file."""
    for path, data in contents.items():
        if os.path.isabs(path) or ".." in Path(path).parts:
            raise InputError("{} leaves the staging folder".format(path))
        target = folder / tree / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

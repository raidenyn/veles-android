"""Stand-ins for the network and for programs."""

import hashlib
import io
import stat
import subprocess
import zipfile

from otp27.pins import Archive


def zip_bytes(top, files, links=None):
    """A zip with one top folder; `files` maps a name to (bytes, mode)."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, (data, mode) in files.items():
            info = zipfile.ZipInfo(f"{top}/{name}")
            info.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(info, data)
        for name, target in (links or {}).items():
            info = zipfile.ZipInfo(f"{top}/{name}")
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(info, target)
    return out.getvalue()


def archive(data, name="tool", unpack_to="tool", revision="1"):
    return Archive(name, f"https://example.invalid/{name}.zip", hashlib.sha256(data).hexdigest(), unpack_to, revision)


class Opener:
    def __init__(self, contents):
        self.contents = contents
        self.opened = []

    def __call__(self, url):
        self.opened.append(url)
        found = self.contents[url]
        if isinstance(found, Exception):
            raise found
        return io.BytesIO(found)


class Runner:
    """Records every call; `answer` decides the exit code from the arguments."""

    def __init__(self, answer=lambda argv: 0):
        self.calls = []
        self.answer = answer

    def __call__(self, argv, **kwargs):
        self.calls.append((list(argv), kwargs))
        result = self.answer(list(argv))
        if isinstance(result, Exception):
            raise result
        return subprocess.CompletedProcess(argv, result, "out\n", "err\n" if result else "")

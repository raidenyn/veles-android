"""Gate C leak scan (OTP-20): search captures of a run for the codes and names that the run used.

Usage: leak_scan.py <secrets.json> <file or folder>...   (the secrets: a JSON list of strings)
       leak_scan.py --self-test

Each secret is searched as UTF-8, UTF-16, hex and Base64 at the three offsets, also inside gzip,
zip, tar and unencrypted Android backup archives. A report names the file, the form and the index
of the secret, never its value. Exit 1 on a hit and on anything that could hide one: a missing or
empty capture, a file that cannot be read and a secret that is too short to search for.

Stdlib only; Python 3.8 compatible.
"""
from __future__ import annotations

import base64
import collections
import gzip
import io
import json
import os
import sys
import tarfile
import tempfile
import zipfile
import zlib

MIN_SECRET_CHARS = 4
MAX_NESTING = 4
BACKUP_MAGIC = b"ANDROID BACKUP\n"

Hit = collections.namedtuple("Hit", "path form index")


class ScanError(Exception):
    """The scan cannot say that the captures are clean."""


def _base64_forms(data):
    """The characters that depend on `data` alone, at each offset in the encoded stream."""
    found = []
    for offset in range(3):
        encoded = base64.b64encode(b"\0" * offset + data + b"\0\0")
        first = (offset * 8 + 5) // 6
        last = (offset + len(data)) * 8 // 6
        piece = encoded[first:last]
        found.extend((piece, piece.replace(b"+", b"-").replace(b"/", b"_")))
    return sorted(set(found))


def forms(value):
    """Every byte form of `value` that is searched for, by the name of the encoding."""
    data = value.encode("utf-8")
    return {
        "utf-8": [data],
        "utf-16-le": [value.encode("utf-16-le")],
        "utf-16-be": [value.encode("utf-16-be")],
        "hex": [data.hex().encode(), data.hex().upper().encode()],
        "base64": _base64_forms(data),
    }


def _backup_body(data):
    header = data.split(b"\n", 4)
    if len(header) != 5 or header[3] != b"none":
        raise ScanError("an Android backup is encrypted or cut off")
    return zlib.decompress(header[4]) if header[2] == b"1" else header[4]


def _zip_members(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return [archive.read(name) for name in archive.namelist()]


def _tar_members(data):
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        return [archive.extractfile(member).read() for member in archive if member.isfile()]


def _unpacked(data):
    """The contents of an archive, or nothing when `data` is not one."""
    if data.startswith(BACKUP_MAGIC):
        return [_backup_body(data)]
    if data.startswith(b"\x1f\x8b"):
        return [gzip.decompress(data)]
    if data.startswith(b"PK\x03\x04"):
        return _zip_members(data)
    if data[257:262] == b"ustar":
        return _tar_members(data)
    return []


def _layers(data, depth=0):
    """`data` and everything that is packed inside it."""
    yield data
    inner = _unpacked(data)
    if inner and depth >= MAX_NESTING:
        raise ScanError("archives are nested too deeply")
    for member in inner:
        yield from _layers(member, depth + 1)


def _contents(path):
    try:
        with open(path, "rb") as handle:
            data = handle.read()
        return data, list(_layers(data))
    except ScanError:
        raise
    except Exception as error:  # Any failure to read or unpack could hide a secret.
        raise ScanError("a capture cannot be read: %s" % type(error).__name__) from None


def _walk_failed(error):
    raise ScanError("a capture folder cannot be read")


def _files(path):
    if os.path.isfile(path):
        return [path]
    if not os.path.isdir(path):
        raise ScanError("a capture is missing")
    return [
        os.path.join(folder, name)
        for folder, _, names in os.walk(path, onerror=_walk_failed)
        for name in sorted(names)
    ]


def _checked(secrets):
    valid = isinstance(secrets, list) and bool(secrets)
    if not valid or not all(isinstance(value, str) and len(value) >= MIN_SECRET_CHARS for value in secrets):
        raise ScanError("the secrets must be a list of strings of %d or more characters" % MIN_SECRET_CHARS)
    return [forms(value) for value in secrets]


def _search(path, layers, wanted):
    return [
        Hit(path, form, index)
        for index, by_form in enumerate(wanted)
        for form, needles in by_form.items()
        if any(needle in layer for layer in layers for needle in needles)
    ]


def _scan_capture(capture, wanted):
    hits, size = [], 0
    for path in _files(capture):
        data, layers = _contents(path)
        size += len(data)
        hits.extend(_search(path, layers, wanted))
    if not size:
        raise ScanError("a capture is empty")
    return hits


def scan(secrets, paths):
    """Every hit of every secret in the files under `paths`."""
    wanted = _checked(secrets)
    if not paths:
        raise ScanError("no capture was named")
    return [hit for capture in paths for hit in _scan_capture(capture, wanted)]


def _self_test():
    """A planted value in a packed capture is found, and a clean one passes."""
    planted = "planted-self-test-value"
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "capture.gz")
        with open(path, "wb") as handle:
            handle.write(gzip.compress(planted.encode()))
        found = scan([planted], [path]) and not scan(["another-value"], [path])
    print("self-test: %s" % ("pass" if found else "FAIL"))
    return 0 if found else 1


def _redacted(path, secrets):
    for index, value in enumerate(secrets):
        path = path.replace(value, "<secret #%d>" % index)
    return path


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    if arguments == ["--self-test"]:
        return _self_test()
    if len(arguments) < 2:
        print("usage: leak_scan.py <secrets.json> <file or folder>...")
        return 1
    try:
        with open(arguments[0], encoding="utf-8") as handle:
            secrets = json.load(handle)
        hits = scan(secrets, arguments[1:])
    except ScanError as error:
        print("leak scan: FAIL, %s" % error)
        return 1
    except (OSError, ValueError):
        print("leak scan: FAIL, the secrets cannot be read")
        return 1
    for hit in hits:
        print("leak scan: hit in %s, secret #%d as %s" % (_redacted(hit.path, secrets), hit.index, hit.form))
    print("leak scan: %s" % ("FAIL" if hits else "pass, %d secrets" % len(secrets)))
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())

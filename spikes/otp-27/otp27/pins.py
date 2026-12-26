"""Every pinned URL, digest and version, from `pins.json`."""

import json
import re
from dataclasses import dataclass

from otp27.paths import ROOT


@dataclass(frozen=True)
class Archive:
    name: str
    url: str
    sha256: str
    unpack_to: str
    revision: str


@dataclass(frozen=True)
class Pins:
    archives: tuple
    container_base: str
    bumble: str
    api: int


def load(path=ROOT / "pins.json"):
    document = json.loads(path.read_text())
    archives = tuple(Archive(**entry) for entry in document.pop("archives"))
    for archive in archives:
        if not re.fullmatch("[0-9a-f]{64}", archive.sha256):
            raise ValueError(f"{archive.name}: sha256 must be 64 hex digits")
    return Pins(archives=archives, **document)

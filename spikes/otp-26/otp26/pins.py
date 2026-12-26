"""Every pinned version, URL, commit and digest, from `pins.json`."""

import json
from dataclasses import dataclass

from otp26.paths import ROOT


@dataclass(frozen=True)
class Pins:
    esp_rustc: str
    esp_toolchain: str
    espup: str
    rustc: str
    ldproxy: str
    espflash: str
    idf_version: str
    idf_url: str
    idf_commit: str
    qemu_release: str
    qemu_url: str
    qemu_sha256: str
    container_base: str
    bumble: str
    crates: dict


def load():
    return Pins(**json.loads((ROOT / "pins.json").read_text()))

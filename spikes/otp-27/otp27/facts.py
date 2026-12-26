"""What the evidence records about the machine, the tools and the app."""

import hashlib
import os
import platform
import re
from pathlib import Path

from otp27 import tools as programs
from otp27.paths import REPO
from otp27.pins import load

# What the APK, the client and the harness are built from.
INPUTS = ("android", "rust", "protocol", "web-extension", "spikes/otp-27", ":(exclude)spikes/otp-27/evidence")


def _match(pattern, text):
    found = re.search(pattern, text, re.MULTILINE)
    return found.group(1).strip() if found else None


def host_facts(cpuinfo, meminfo, os_release, kernel, cores):
    kib = _match(r"^MemTotal:\s+(\d+) kB", meminfo)
    return {
        "cpu": _match(r"^model name\s*:(.*)$", cpuinfo) or "unknown",
        "cores": cores,
        "memory_gib": round(int(kib) / 1024**2, 1) if kib else None,
        "os": _match(r'^PRETTY_NAME="(.*)"$', os_release) or "unknown",
        "kernel": kernel,
    }


def _text(path):
    try:
        return Path(path).read_text()
    except OSError:
        return ""


def host():
    return host_facts(
        _text("/proc/cpuinfo"), _text("/proc/meminfo"), _text("/etc/os-release"),
        platform.release(), os.cpu_count(),
    )


def _output(run, argv, repo=REPO):
    return programs.checked(run, argv, cwd=repo).strip()


def tools(run):
    pins = load()
    revisions = {archive.name: archive.revision for archive in pins.archives}
    return {
        **revisions,
        "bumble": pins.bumble,
        "container_base": pins.container_base,
        "docker": _output(run, ["docker", "version", "--format", "{{.Server.Version}}"]),
        "node": _output(run, ["node", "--version"]),
        "python": platform.python_version(),
    }


def apk(repo, path, run):
    return {
        "commit": _output(run, ["git", "rev-parse", "HEAD"], repo),
        "dirty": bool(_output(run, ["git", "status", "--porcelain", "--", *INPUTS], repo)),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }

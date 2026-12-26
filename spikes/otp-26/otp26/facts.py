"""What the evidence records about the machine, the tools and the images."""

import json
import os
import platform
import re
from pathlib import Path

from otp26 import tools
from otp26.lines import PREFIX
from otp26.paths import ROOT

# The container packages that host the emulator and build the linux target.
PACKAGES = (
    "libpixman-1-0", "libsdl2-2.0-0", "libslirp0", "libglib2.0-0t64", "libgcrypt20",
    "cmake", "ninja-build", "gcc", "python3",
)
_SIZE = re.compile(r"App/part\. size:\s+([\d,]+)/")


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


def this_host():
    return host_facts(
        _text("/proc/cpuinfo"), _text("/proc/meminfo"), _text("/etc/os-release"),
        platform.release(), os.cpu_count(),
    )


def _output(context, *argv):
    return tools.checked(context.run, tools.Command(argv, ROOT, timeout=2 * tools.MINUTE))


def _first_line(context, *argv):
    return (_output(context, *argv).strip().splitlines() or [""])[0]


def _in_container(context, name, *script):
    command = tools.in_container(
        context.pins, context.cache, context.repo, f"veles-otp26-facts-{name}-{os.getpid()}", list(script)
    )
    return tools.checked(context.run, command)


def tool_facts(context):
    pins = context.pins
    qemu = str(tools.qemu_binary(pins, context.cache))
    packages = _in_container(context, "packages", "dpkg-query", "-W", *PACKAGES)
    return {
        "rustc_esp": _first_line(context, "rustc", "+esp", "--version"),
        "rustc": _first_line(context, "rustc", f"+{pins.rustc}", "--version"),
        "espflash": _first_line(context, "espflash", "--version"),
        "ldproxy": pins.ldproxy,
        "docker": _first_line(context, "docker", "version", "--format", "{{.Server.Version}}"),
        "python": platform.python_version(),
        "bumble": pins.bumble,
        "esp_idf": pins.idf_version,
        "esp_idf_commit": pins.idf_commit,
        "qemu": (_in_container(context, "qemu", qemu, "--version").strip().splitlines() or [""])[0],
        "container_base": pins.container_base,
        "container_packages": packages.strip().splitlines(),
    }


def image_sizes(log):
    """The application size that `espflash` printed below each `build` line."""
    sizes, variant = {}, None
    for line in log.splitlines():
        if line.startswith(PREFIX):
            variant = json.loads(line[len(PREFIX) :]).get("variant")
        size = _SIZE.search(line)
        if size and variant:
            sizes[variant] = int(size.group(1).replace(",", ""))
    return sizes

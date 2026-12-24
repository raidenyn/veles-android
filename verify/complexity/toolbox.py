"""Install and locate the pinned tools (design D2)."""
import hashlib
import io
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from baseline import InputError, read_json

INSTALL_COMMAND = "python3 -I verify/complexity/cli.py install"
MARKER = ".ok"
BINARIES = {"rust-code-analysis": "rust-code-analysis-cli"}


class Toolbox:
    def __init__(self, tools, cache, platform_key, python_tag, fetch, run):
        self.tools = tools
        self.cache = Path(cache)
        self.platform_key = platform_key
        self.python_tag = python_tag
        self.fetch = fetch
        self.run = run

    def version(self, tool):
        return self.tools[tool]["version"]

    def _pin(self, tool):
        platforms = self.tools[tool]["platforms"]
        keys = ("any", self.platform_key, "{}-{}".format(self.python_tag, self.platform_key))
        for key in keys:
            if key in platforms:
                return platforms[key]
        raise InputError("{} has no pinned build for {} ({})".format(tool, self.platform_key, self.python_tag))

    def _folder(self, tool):
        pin = self._pin(tool)
        digest = pin.get("sha256", "cargo")
        return self.cache / tool / "{}-{}".format(self.version(tool), digest[:12])

    def _target(self, tool, folder):
        url = self._pin(tool).get("url", "")
        if url.endswith(".whl"):
            return folder
        if url.endswith(".jar"):
            return folder / url.rsplit("/", 1)[1]
        return folder / BINARIES.get(tool, tool)

    def locate(self, tool) -> str:
        folder = self._folder(tool)
        if not (folder / MARKER).is_file():
            raise InputError("{} is not installed; run `{}`".format(tool, INSTALL_COMMAND))
        return str(self._target(tool, folder))

    def install(self, tool) -> str:
        folder = self._folder(tool)
        if (folder / MARKER).is_file():
            return str(self._target(tool, folder))
        folder.parent.mkdir(parents=True, exist_ok=True)
        temp = Path(tempfile.mkdtemp(prefix=".tmp-", dir=str(folder.parent)))
        try:
            self._fill(tool, temp)
            (temp / MARKER).write_text("", "utf-8")
            self._place(tool, temp, folder)
        finally:
            shutil.rmtree(str(temp), ignore_errors=True)
        return str(self._target(tool, folder))

    def _place(self, tool, temp, folder):
        shutil.rmtree(str(folder), ignore_errors=True)
        try:
            os.replace(str(temp), str(folder))
        except OSError as error:
            # Another worktree installed the same pin first: its copy is complete.
            if not (folder / MARKER).is_file():
                raise InputError("cannot install {}: {}".format(tool, error))

    def _fill(self, tool, temp):
        pin = self._pin(tool)
        if pin.get("cargo"):
            self._cargo(tool, temp)
            return
        data = self.fetch(pin["url"])
        digest = hashlib.sha256(data).hexdigest()
        if digest != pin["sha256"]:
            raise InputError("{}: wrong digest, expected {}, got {}".format(tool, pin["sha256"], digest))
        url = pin["url"]
        if url.endswith(".tar.gz"):
            _untar(data, temp)
        elif url.endswith(".whl"):
            _unzip(data, temp)
        else:
            self._target(tool, temp).write_bytes(data)
        self._make_executable(tool, temp, url)

    def _make_executable(self, tool, temp, url):
        if not url.endswith((".jar", ".whl")):
            os.chmod(str(self._target(tool, temp)), 0o755)

    def _cargo(self, tool, temp):
        root = temp / "cargo"
        crate = BINARIES[tool]
        self.run(["cargo", "install", "--locked", "--version", self.version(tool), "--root", str(root), crate])
        os.replace(str(root / "bin" / crate), str(temp / crate))
        shutil.rmtree(str(root), ignore_errors=True)


def _safe(name):
    if name.startswith("/") or ".." in Path(name).parts:
        raise InputError("unsafe archive member: {}".format(name))


def _untar(data, folder):
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar.getmembers():
            _safe(member.name)
            if not (member.isfile() or member.isdir()):
                raise InputError("unsafe archive member: {}".format(member.name))
        tar.extractall(str(folder))


def _unzip(data, folder):
    with zipfile.ZipFile(io.BytesIO(data)) as zipped:
        for name in zipped.namelist():
            _safe(name)
        zipped.extractall(str(folder))


def platform_key(system=None, machine=None):
    system = system or platform.system()
    machine = machine or platform.machine()
    names = {"x86_64": "x86_64", "amd64": "x86_64", "aarch64": "arm64", "arm64": "arm64"}
    systems = {"Linux": "linux", "Darwin": "macos"}
    return "{}-{}".format(systems.get(system, system.lower()), names.get(machine.lower(), machine))


def _download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "veles-complexity-check"})
    try:
        with urllib.request.urlopen(request, timeout=600) as response:
            return response.read()
    except OSError as error:
        raise InputError("cannot download {}: {}".format(url, error))


def _run(argv):
    try:
        subprocess.run(argv, check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        raise InputError("{} failed: {}".format(argv[0], error))


def cache_folder(env):
    if env.get("VELES_COMPLEXITY_CACHE"):
        return Path(env["VELES_COMPLEXITY_CACHE"])
    base = env.get("XDG_CACHE_HOME") or os.path.join(env.get("HOME", "/"), ".cache")
    return Path(base) / "veles-complexity"


def real_toolbox(folder, env) -> Toolbox:
    tag = "cp{}{}".format(sys.version_info[0], sys.version_info[1])
    tools = read_json(folder / "tools.json")
    return Toolbox(tools, cache_folder(env), platform_key(), tag, _download, _run)


def check_detekt_pin(tools, versions_toml_text):
    match = re.search(r'^detekt\s*=\s*"([^"]+)"', versions_toml_text, re.MULTILINE)
    android = match.group(1) if match else "none"
    pinned = tools["detekt"]["version"]
    if android != pinned:
        message = "the Android build pins detekt {} but verify/complexity/tools.json pins {}; change the pin"
        raise InputError(message.format(android, pinned))


def java(env) -> str:
    home = env.get("JAVA_HOME")
    return os.path.join(home, "bin", "java") if home else "java"

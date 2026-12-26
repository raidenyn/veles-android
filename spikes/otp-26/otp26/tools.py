"""Everything that leaves the process: programs, downloads and containers, plus `setup`."""

import contextlib
import hashlib
import os
import re
import selectors
import shutil
import subprocess
import tarfile
import time
import urllib.request
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from otp26.paths import ROOT
from otp26.pins import load

MINUTE = 60.0
# The versions of every package in the two ESP-IDF Python environments.
CONSTRAINTS = ROOT / "idf-python.constraints.txt"


Runner = Callable[["Command"], subprocess.CompletedProcess]


class ToolError(Exception):
    """A missing or different tool, or a failed download; the CLI exits 2."""


@dataclass(frozen=True)
class Command:
    argv: tuple
    cwd: Path
    env: Mapping = field(default_factory=dict)
    timeout: float = MINUTE


def run(command):
    """`env` is added to the process environment."""
    return subprocess.run(
        list(command.argv),
        cwd=command.cwd,
        env={**os.environ, **command.env},
        timeout=command.timeout,
        capture_output=True,
        text=True,
        errors="replace",
    )


def call(runner, command):
    try:
        return runner(command)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ToolError(f"{command.argv[0]} did not run: {error}") from error


def checked(runner, command):
    result = call(runner, command)
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()[-2000:]
        raise ToolError(f"{' '.join(command.argv[:3])} failed with {result.returncode}: {detail}")
    return result.stdout


@dataclass(frozen=True)
class Streamed:
    log: str
    ended: str  # "stop-text" | "exit" | "limit"
    code: int = 0  # the program's own exit code, meaningful when it ended by itself


Streamer = Callable[[Command, tuple], Streamed]


def _read_until(pipe, stop_texts, deadline, clock):
    data = bytearray()
    with selectors.DefaultSelector() as selector:
        selector.register(pipe, selectors.EVENT_READ)
        while (left := deadline - clock()) > 0:
            if not selector.select(left):
                continue
            chunk = os.read(pipe.fileno(), 65536)
            if not chunk:
                return data, "exit"
            data += chunk
            if any(text.encode() in data for text in stop_texts):
                return data, "stop-text"
    return data, "limit"


def _finish(process, ended):
    """Ends the program; one that closed its output gets a moment to report its exit code."""
    if ended == "exit":
        with contextlib.suppress(subprocess.TimeoutExpired):
            process.wait(MINUTE)
    process.kill()
    return process.wait()


def stream(command, stop_texts, clock=time.monotonic):
    """Reads stdout and stderr until a stop text, the end of the program or its limit."""
    deadline = clock() + command.timeout
    try:
        process = subprocess.Popen(
            list(command.argv),
            cwd=command.cwd,
            env={**os.environ, **command.env},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
    except OSError as error:
        raise ToolError(f"{command.argv[0]} did not run: {error}") from error
    ended = "interrupted"
    try:
        data, ended = _read_until(process.stdout, stop_texts, deadline, clock)
    finally:
        code = _finish(process, ended)
        process.stdout.close()
    return Streamed(data.decode(errors="replace"), ended, code)


def libclang_dir(rustup):
    found = sorted(rustup.glob("toolchains/esp/xtensa-esp32-elf-clang/*/esp-clang/lib"))
    if not found:
        raise ToolError(f"no esp clang below {rustup}; run `espup install`")
    return found[-1]


def _install_hint(name):
    pins = load()
    return {
        "rustc +esp": f"cargo install espup@{pins.espup} --locked && espup install --toolchain-version {pins.esp_toolchain}",
        "rustc +1.98.0": f"rustup toolchain install {pins.rustc}",
        "ldproxy": f"cargo install ldproxy@{pins.ldproxy} --locked",
        "espflash": f"cargo install espflash@{pins.espflash} --locked",
    }[name]


def check_version(name, output, wanted):
    if not re.search(rf"(?<![\w.]){re.escape(wanted)}(?![\w.])", output):
        found = output.strip()[:200]
        raise ToolError(f"{name}: found {found!r}, need {wanted!r}. Install: {_install_hint(name)}")


def _digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _download(url, part, open_url):
    try:
        with open_url(url) as stream, part.open("wb") as out:
            shutil.copyfileobj(stream, out)
    except OSError as error:
        raise ToolError(f"download of {url} failed: {error}") from error


def fetch(url, sha256, target, open_url=urllib.request.urlopen):
    """The target appears only when the whole download has the pinned digest."""
    if target.is_file() and _digest(target) == sha256:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    try:
        _download(url, part, open_url)
        found = _digest(part)
        if found != sha256:
            raise ToolError(f"{url}: SHA-256 is {found}, the pin is {sha256}")
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)


def docker_argv(image, name, cache, repo, command, network=False):
    """A container as the calling user, with the cache writable and the repository read-only."""
    offline = [] if network else ["--network", "none"]
    return [
        "docker", "run", "--rm", "--init", "--name", name, *offline,
        "--user", f"{os.getuid()}:{os.getgid()}",
        "-v", f"{cache}:{cache}", "-v", f"{repo}:{repo}:ro",
        "-e", f"HOME={cache}/home",
        image, *command,
    ]


def image_tag():
    return f"veles-otp26:{_digest(ROOT / 'container/Dockerfile')[:12]}"


def idf_dir(pins, cache):
    return cache / "espressif" / "esp-idf" / pins.idf_version


def qemu_binary(pins, cache):
    return cache / "qemu" / pins.qemu_release / "qemu" / "bin" / "qemu-system-xtensa"


def idf_tools_dir(cache):
    return cache / "idf-linux-tools"


def bumble_python(cache):
    return cache / "bumble-venv" / "bin" / "python"


def idf_environment(pins, cache):
    """The variables `idf.py` needs inside the container."""
    idf = idf_dir(pins, cache)
    return {
        "IDF_PATH": str(idf),
        "IDF_TOOLS_PATH": str(idf_tools_dir(cache)),
        "ESP_IDF_VERSION": pins.idf_version.removeprefix("v").rsplit(".", 1)[0],
        "GIT_CONFIG_COUNT": "1",
        "GIT_CONFIG_KEY_0": "safe.directory",
        "GIT_CONFIG_VALUE_0": "*",
    }


def _check_docker(runner):
    checked(runner, Command(("docker", "version", "--format", "{{.Server.Version}}"), ROOT))


HOST_TOOLS = ("rustc +1.98.0",)
FIRMWARE_TOOLS = ("rustc +esp", "ldproxy", "espflash")


def _version_probes(pins):
    """Per tool: the command that names its version, and the text that must be in the answer."""
    return {
        "rustc +esp": (("rustc", "+esp", "--version"), pins.esp_rustc),
        "rustc +1.98.0": (("rustc", f"+{pins.rustc}", "--version"), f"rustc {pins.rustc}"),
        # ldproxy has no version option, so cargo's install record is asked.
        "ldproxy": (("cargo", "install", "--list"), f"ldproxy v{pins.ldproxy}"),
        "espflash": (("espflash", "--version"), f"espflash {pins.espflash}"),
    }


def check_versions(pins, runner, names):
    probes = _version_probes(pins)
    for name in names:
        argv, wanted = probes[name]
        check_version(name, checked(runner, Command(argv, ROOT)), wanted)


def require_container(runner):
    """Docker answers this user and `setup` has built the harness image."""
    _check_docker(runner)
    if call(runner, Command(("docker", "image", "inspect", image_tag()), ROOT)).returncode:
        raise ToolError(f"no {image_tag()} image; run `harness.py setup` first")


def require_idf(pins, cache, runner):
    """The checkout is there and is the pinned commit; this never clones."""
    target = idf_dir(pins, cache)
    if not target.is_dir():
        raise ToolError(f"no ESP-IDF at {target}; run `harness.py setup` first")
    head = checked(runner, Command(("git", "-C", str(target), "rev-parse", "HEAD"), cache)).strip()
    if head != pins.idf_commit:
        raise ToolError(f"ESP-IDF at {target} is commit {head}, the pin is {pins.idf_commit}; remove it")


def _distribution(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def python_env_problems(env, constraints=CONSTRAINTS):
    """Every package installed below `env` that is not the pinned version; none without `env`."""
    pinned = dict(line.split("==") for line in constraints.read_text().split())
    wanted = {_distribution(name): version for name, version in pinned.items()}
    problems = []
    for found in sorted(env.glob("lib/python*/site-packages/*.dist-info")):
        name, version = found.name.removesuffix(".dist-info").rsplit("-", 1)
        want = wanted.get(_distribution(name))
        if version != want:
            problems.append(f"Python package {name} {version}, the pin is {want or 'none'}")
    return problems


def idf_python_problems(tools_folder):
    envs = sorted((tools_folder / "python_env").glob("*"))
    return [problem for env in envs for problem in python_env_problems(env)]


def require_idf_python(tools_folder):
    problems = idf_python_problems(tools_folder)
    if problems:
        listed = "; ".join(problems[:5])
        # `embuild` creates the firmware's environment during the build, `setup` the other one.
        step = "firmware" if tools_folder.name == "espressif" else "setup"
        raise ToolError(f"{listed}. Remove {tools_folder / 'python_env'} and run `harness.py {step}`")


def require_emulator(pins, cache):
    if not qemu_binary(pins, cache).is_file():
        raise ToolError(f"no QEMU at {qemu_binary(pins, cache)}; run `harness.py setup` first")


def _clone_idf(pins, cache, runner):
    target = idf_dir(pins, cache)
    if not target.is_dir():
        part = target.with_name(target.name + ".part")
        shutil.rmtree(part, ignore_errors=True)
        part.parent.mkdir(parents=True, exist_ok=True)
        argv = (
            "git", "clone", "--recursive", "--shallow-submodules", "--depth", "1",
            "--branch", pins.idf_version, pins.idf_url, str(part),
        )
        checked(runner, Command(argv, cache, timeout=60 * MINUTE))
        os.replace(part, target)
    require_idf(pins, cache, runner)


def _unpack_qemu(pins, cache, runner):
    archive = cache / "downloads" / pins.qemu_url.rsplit("/", 1)[1]
    fetch(pins.qemu_url, pins.qemu_sha256, archive)
    if qemu_binary(pins, cache).is_file():
        return
    target = cache / "qemu" / pins.qemu_release
    part = target.with_name(target.name + ".part")
    shutil.rmtree(part, ignore_errors=True)
    shutil.rmtree(target, ignore_errors=True)
    with tarfile.open(archive) as tar:
        tar.extractall(part, filter="data")
    os.replace(part, target)


def _build_image(pins, cache, runner):
    if call(runner, Command(("docker", "image", "inspect", pins.container_base), ROOT)).returncode:
        checked(runner, Command(("docker", "pull", pins.container_base), ROOT, timeout=20 * MINUTE))
    if call(runner, Command(("docker", "image", "inspect", image_tag()), ROOT)).returncode:
        argv = ("docker", "build", "-t", image_tag(), str(ROOT / "container"))
        checked(runner, Command(argv, ROOT, timeout=30 * MINUTE))


def in_container(pins, cache, repo, name, script: Sequence, env=(), network=False, timeout=10 * MINUTE):
    """A `Command` that runs `script` in the harness image."""
    settings = [f"{key}={value}" for key, value in dict(env).items()]
    argv = docker_argv(image_tag(), name, cache, repo, ["env", *settings, *script], network)
    return Command(tuple(argv), cache, timeout=timeout)


def _idf_python_ready(cache, marker):
    """Installed from these constraints, still there and unchanged."""
    folder = idf_tools_dir(cache)
    if not marker.is_file() or marker.read_text() != _digest(CONSTRAINTS):
        return False
    return any((folder / "python_env").glob("*")) and not idf_python_problems(folder)


def _install_idf_python(pins, cache, runner, repo):
    """The one container step that needs the network."""
    marker = idf_tools_dir(cache) / "python-env-ready"
    if _idf_python_ready(cache, marker):
        return
    script = ["python3", str(idf_dir(pins, cache) / "tools/idf_tools.py"), "install-python-env"]
    command = in_container(
        pins, cache, repo, f"veles-otp26-setup-{os.getpid()}", script,
        env={**idf_environment(pins, cache), "PIP_CONSTRAINT": str(CONSTRAINTS)}, network=True, timeout=30 * MINUTE,
    )
    checked(runner, command)
    require_idf_python(idf_tools_dir(cache))
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(_digest(CONSTRAINTS))


def _install_bumble(cache, runner):
    requirements = ROOT / "ble/requirements.txt"
    marker = cache / "bumble-venv" / "requirements.sha256"
    if marker.is_file() and marker.read_text() == _digest(requirements):
        return
    venv = ("python3", "-m", "venv", "--clear", str(cache / "bumble-venv"))
    checked(runner, Command(venv, cache, timeout=5 * MINUTE))
    pip = (str(bumble_python(cache)), "-m", "pip", "install", "--require-hashes", "-r", str(requirements))
    checked(runner, Command(pip, cache, timeout=15 * MINUTE))
    marker.write_text(_digest(requirements))


def setup(pins, cache, runner, repo):
    """Checks the host tools, then downloads and builds what the legs need."""
    _check_docker(runner)
    check_versions(pins, runner, HOST_TOOLS + FIRMWARE_TOOLS)
    (cache / "home").mkdir(parents=True, exist_ok=True)
    _clone_idf(pins, cache, runner)
    _unpack_qemu(pins, cache, runner)
    _build_image(pins, cache, runner)
    _install_idf_python(pins, cache, runner, repo)
    _install_bumble(cache, runner)

"""One function per leg: run it, keep its log, judge the log."""

import json
import os
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from pathlib import Path

from otp26 import tools
from otp26.lines import PREFIX
from otp26.paths import ROOT
from otp26.pins import Pins
from otp26.verdict import Verdict, expected_vectors, judge_ble, judge_spake2


_COLOUR = re.compile(r"\x1b\[[0-9;]*m")


@dataclass
class Context:
    cache: Path
    repo: Path
    pins: Pins
    run: tools.Runner
    stream: tools.Streamer = tools.stream
    rustup: Path = field(default_factory=lambda: Path.home() / ".rustup")


@dataclass
class LegResult:
    name: str
    log: str
    verdict: Verdict


def _with_exit(verdict, code):
    """A verdict cannot pass when the program that printed the log failed."""
    if not code:
        return verdict
    return replace(verdict, passed=False, problems=(*verdict.problems, f"exit {code}"))


def _note(event):
    """A line that no judge accepts, so that judging the log again cannot pass a failed run."""
    return json.dumps(event) + "\n"


def run_ble(context):
    argv = (str(tools.bumble_python(context.cache)), str(ROOT / "ble/roundtrip.py"))
    result = tools.call(context.run, tools.Command(argv, context.cache, timeout=2 * tools.MINUTE))
    log = result.stdout + _COLOUR.sub("", result.stderr)
    if result.returncode:
        log = _note({"step": "leg-failed", "exit": result.returncode}) + log
    return LegResult("ble", log, _with_exit(judge_ble(result.stdout), result.returncode))


def run_contained(context, name, command):
    """A container outlives a `docker run` that is stopped from outside, so remove it then."""
    try:
        return tools.call(context.run, command)
    except BaseException:
        remove = tools.Command(("docker", "rm", "-f", name), context.cache)
        tools.call(context.run, remove)
        raise


def _expected(context):
    crypto = context.repo / "protocol/v1/fixtures/crypto.json"
    return expected_vectors(json.loads(crypto.read_text()))


def _idf_python(context):
    found = sorted((tools.idf_tools_dir(context.cache) / "python_env").glob("*/bin"))
    if not found:
        raise tools.ToolError("no ESP-IDF Python environment; run `harness.py setup` first")
    return found[0]


def _build_failed(name, log):
    return LegResult(name, log, Verdict(False, ("the build failed",)))


def _build_shim(context):
    target = context.cache / "shim"
    argv = ("cargo", "build", "--release", "--locked", "--target-dir", str(target))
    command = tools.Command(argv, ROOT / "linux/shim", timeout=20 * tools.MINUTE)
    return tools.call(context.run, command), target / "release/libspike_shim.a"


def _in_linux_container(context, step, script, env, timeout):
    name = f"veles-otp26-linux-{step}-{os.getpid()}"
    command = tools.in_container(
        context.pins, context.cache, context.repo, name, script, env=env, timeout=timeout
    )
    return run_contained(context, name, command)


def _build_app(context, archive):
    """`idf.py` writes only below the cache: the repository is mounted read-only."""
    build = context.cache / "linux-build"
    python = _idf_python(context)
    env = {
        **tools.idf_environment(context.pins, context.cache),
        "IDF_PYTHON_ENV_PATH": str(python.parent),
        "IDF_COMPONENT_MANAGER": "0",
        "PATH": f"{python}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    }
    script = [
        str(python / "python"), str(tools.idf_dir(context.pins, context.cache) / "tools/idf.py"),
        "--preview", "-C", str(ROOT / "linux"), "-B", str(build),
        "-D", f"SDKCONFIG={build}/sdkconfig", "-D", "IDF_TARGET=linux",
        "-D", f"OTP26_SHIM={archive}", "build",
    ]
    result = _in_linux_container(context, "build", script, env, 20 * tools.MINUTE)
    return result, build / "otp26_linux.elf"


def _stream_contained(context, name, command, stop_texts):
    """The container is removed however the stream ends, `docker run` alone would leave it."""
    try:
        return context.stream(command, stop_texts)
    finally:
        remove = tools.Command(("docker", "rm", "-f", name), context.cache)
        tools.call(context.run, remove)


def _run_app(context, elf):
    """Streamed, so that an application that hangs keeps what it printed."""
    name = f"veles-otp26-linux-run-{os.getpid()}"
    command = tools.in_container(
        context.pins, context.cache, context.repo, name, [str(elf)], timeout=tools.MINUTE
    )
    return _stream_contained(context, name, command, ())


def _with_end(verdict, ran):
    if ran.ended == "limit":
        problems = (*verdict.problems, "stopped at its limit")
        return replace(verdict, passed=False, problems=problems)
    return _with_exit(verdict, ran.code)


def run_linux(context):
    built, archive = _build_shim(context)
    log = built.stdout + built.stderr
    if built.returncode:
        return _build_failed("linux", log)
    built, elf = _build_app(context, archive)
    log += built.stdout + built.stderr
    if built.returncode:
        return _build_failed("linux", log)
    ran = _run_app(context, elf)
    verdict = judge_spake2(ran.log, "linux", _expected(context))
    log += ran.log
    if ran.ended == "limit" or ran.code:
        log = PREFIX + _note({"event": "leg-failed", "ended": ran.ended, "exit": ran.code}) + log
    return LegResult("linux", log, _with_end(verdict, ran))


VARIANTS = ("plain", "qemu")
# The judged image gets time for the vectors; the plain one only has to show where it stops.
QEMU_LIMITS = {"qemu": 90.0, "plain": 20.0, "wall": 90.0}
STOP_TEXTS = ("Rebooting...", '"radio-up"}')
ICOUNT = ("-icount", "shift=0,align=off,sleep=off")
TARGET = "xtensa-esp32s3-espidf"


def image_path(cache, variant):
    return cache / "images" / f"{variant}.bin"


def _build_environment(context):
    return {
        "ESP_IDF_TOOLS_INSTALL_DIR": f"custom:{context.cache / 'espressif'}",
        "LIBCLANG_PATH": str(tools.libclang_dir(context.rustup)),
        # The build finds `sdkconfig.defaults` here although the target folder is elsewhere.
        "CARGO_WORKSPACE_DIR": str(ROOT / "firmware"),
        # `embuild` installs the ESP-IDF Python packages with pip, which reads this.
        "PIP_CONSTRAINT": str(tools.CONSTRAINTS),
    }


def _build_variant(context, variant, env):
    features = ("--features", variant) if variant == "qemu" else ()
    target = context.cache / "firmware-target"
    argv = ("cargo", "build", "--release", "--locked", "--target-dir", str(target), *features)
    command = tools.Command(argv, ROOT / "firmware", env, 90 * tools.MINUTE)
    return tools.call(context.run, command)


def _save_image(context, variant):
    release = context.cache / "firmware-target" / TARGET / "release"
    image = image_path(context.cache, variant)
    image.parent.mkdir(parents=True, exist_ok=True)
    argv = (
        "espflash", "save-image", "--skip-update-check", "--chip", "esp32s3", "--merge",
        "--flash-size", "4mb", "--bootloader", str(release / "bootloader.bin"),
        "--partition-table", str(release / "partition-table.bin"),
        str(release / "otp26-firmware"), str(image),
    )
    return tools.call(context.run, tools.Command(argv, context.cache, timeout=5 * tools.MINUTE))


def _build_line(variant, code):
    return PREFIX + json.dumps({"event": "build", "variant": variant, "exit": code}) + "\n"


def run_firmware(context):
    """Both variants, each built and saved before the next replaces the ELF."""
    env = _build_environment(context)
    log, problems, codes = "", [], []
    for variant in VARIANTS:
        image_path(context.cache, variant).unlink(missing_ok=True)
        built = _build_variant(context, variant, env)
        codes.append(built.returncode)
        log += built.stdout + built.stderr + _build_line(variant, built.returncode)
        if built.returncode:
            problems.append(f"the {variant} build failed")
            continue
        saved = _save_image(context, variant)
        log += saved.stdout + saved.stderr
        if saved.returncode:
            problems.append(f"saving the {variant} image failed")
    problems += tools.idf_python_problems(context.cache / "espressif")
    if problems and not any(codes):
        # The recommendation reads the build lines, so a failed leg must not leave only good ones.
        log += PREFIX + _note({"event": "leg-failed", "problems": problems})
    return LegResult("firmware", log, Verdict(not problems, tuple(problems)))


def _qemu_command(context, kind, variant):
    image = image_path(context.cache, variant)
    if not image.is_file():
        raise tools.ToolError(f"no {variant} image; run `harness.py firmware` first")
    flash = context.cache / "qemu-run" / f"{kind}" / f"{variant}.bin"
    flash.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(image, flash)  # QEMU writes to its flash file.
    name = f"veles-otp26-qemu-{kind}-{os.getpid()}"
    script = [
        str(tools.qemu_binary(context.pins, context.cache)), "-nographic", "-no-reboot",
        "-machine", "esp32s3", "-drive", f"file={flash},if=mtd,format=raw",
        *(() if kind == "wall" else ICOUNT),
    ]
    command = tools.in_container(
        context.pins, context.cache, context.repo, name, script, timeout=QEMU_LIMITS[kind]
    )
    return name, command


def _judged(context, leg, streamed):
    verdict = judge_spake2(streamed.log, "esp32s3", _expected(context))
    return LegResult(leg, streamed.log, verdict)


def run_qemu(context):
    """The judged run, the plain image for the record, then the judged image for wall time."""
    runs = {kind: (kind, "plain" if kind == "plain" else "qemu") for kind in QEMU_LIMITS}
    commands = {kind: _qemu_command(context, *run) for kind, run in runs.items()}
    with ThreadPoolExecutor(max_workers=2) as pool:
        counted = {
            kind: pool.submit(_stream_contained, context, *commands[kind], STOP_TEXTS)
            for kind in ("qemu", "plain")
        }
        booted = {kind: future.result() for kind, future in counted.items()}
    # Alone, so that the other emulator does not change the host time.
    wall = _stream_contained(context, *commands["wall"], STOP_TEXTS)
    plain = LegResult("qemu-plain", booted["plain"].log, Verdict(True, ()))
    return _judged(context, "qemu", booted["qemu"]), plain, _judged(context, "qemu-wall", wall)

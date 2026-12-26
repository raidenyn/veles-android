"""The phone: the Android emulator and its virtual Bluetooth controller, in one container."""

import contextlib
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from otp27 import tools
from otp27.paths import ROOT

BOOT_POLLS = 180
ADB = "/sdk/platform-tools/adb"

_CONFIG = {
    "AvdId": "veles", "abi.type": "x86_64", "disk.dataPartition.size": "4G", "hw.cpu.arch": "x86_64",
    "hw.cpu.ncore": "4", "hw.gpu.enabled": "yes", "hw.gpu.mode": "swiftshader_indirect", "hw.keyboard": "yes",
    "hw.lcd.density": "320", "hw.lcd.height": "1280", "hw.lcd.width": "720", "hw.ramSize": "3072",
    "image.sysdir.1": "system-images/android-36/google_apis/x86_64/", "tag.id": "google_apis",
}
_ENVIRONMENT = {
    "HOME": "/work/home", "TMPDIR": "/work/tmp", "XDG_RUNTIME_DIR": "/work/xdg",
    "ANDROID_SDK_ROOT": "/sdk", "ANDROID_HOME": "/sdk", "ANDROID_AVD_HOME": "/work/avd",
    "ANDROID_EMULATOR_HOME": "/work/emulator-home",
}
_ARGUMENTS = (
    "-avd", "veles", "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot", "-no-metrics",
    "-gpu", "swiftshader_indirect",
)


@dataclass
class Emulator:
    name: str
    folder: Path
    run: object
    seconds: float = field(default=0.0)

    def exec(self, *argv, **kwargs):
        return tools.checked(self.run, ["docker", "exec", self.name, *argv], **kwargs)

    def adb(self, *argv):
        return self.exec(ADB, *argv, timeout=2 * tools.MINUTE)

    def link_argv(self):
        return ["docker", "exec", "-i", self.name, "/opt/link/bin/python", "/link/link.py"]


def _write_avd(folder, api):
    avd = folder / "avd" / "veles.avd"
    avd.mkdir(parents=True)
    ini = f"avd.ini.encoding=UTF-8\npath=/work/avd/veles.avd\ntarget=android-{api}\n"
    (folder / "avd" / "veles.ini").write_text(ini)
    (avd / "config.ini").write_text("".join(f"{key}={value}\n" for key, value in _CONFIG.items()))
    for name in ("home", "tmp", "xdg", "emulator-home"):
        (folder / name).mkdir()


def _run_argv(name, cache, folder, kvm_gid):
    settings = [flag for key, value in _ENVIRONMENT.items() for flag in ("-e", f"{key}={value}")]
    return [
        "docker", "run", "-d", "--rm", "--init", "--name", name, "--network", "none",
        "--user", f"{os.getuid()}:{os.getgid()}", "--device", "/dev/kvm", "--group-add", str(kvm_gid),
        "-v", f"{cache}/sdk:/sdk:ro", "-v", f"{folder}:/work", "-v", f"{ROOT}/link:/link:ro",
        *settings, tools.image_tag(), "/sdk/emulator/emulator", *_ARGUMENTS,
    ]


def _ready(emulator):
    try:
        return emulator.adb("shell", "getprop", "sys.boot_completed").strip() == "1"
    except tools.ToolError:
        return False


def _wait(emulator, pause):
    for _ in range(BOOT_POLLS):
        if _ready(emulator):
            return
        pause(1)
    raise tools.ToolError("the emulator did not finish booting")


@contextlib.contextmanager
def booted(cache, pins, kvm_gid, run, pause, clock):
    """A booted phone; its container is stopped however the block ends."""
    name = f"veles-otp27-{os.getpid()}"
    folder = cache / "runs" / name
    shutil.rmtree(folder, ignore_errors=True)
    _write_avd(folder, pins.api)
    started = clock()
    try:
        tools.checked(run, _run_argv(name, cache, folder, kvm_gid))
        emulator = Emulator(name, folder, run)
        _wait(emulator, pause)
        emulator.seconds = round(clock() - started, 1)
        yield emulator
    finally:
        with contextlib.suppress(OSError):
            run(["docker", "rm", "-f", name])
        shutil.rmtree(folder, ignore_errors=True)

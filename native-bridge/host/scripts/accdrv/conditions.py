"""Deliberate conditions of a case (design D11): the radio switched off, the service held by another program.

Each one is applied, read back, restored and read back again. The native code of a case is read here, from a source
outside the bridge. What the rig cannot make stays an owner exception and is refused.
"""
import json
import shutil
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

from .errors import Blocked
from .macid import APPROVED_BUNDLE_ID

ACCEPTANCE = Path(__file__).resolve().parents[2] / "acceptance"
RADIO_APP = "VelesOtpDebug.app"
RESULT_WAIT_S = 15.0
HOLDER_WAIT_S = 30.0
# what reading beside the bridge must show while the condition holds
FITTING_CODES = {"radio": ("off",), "service": ("SharingViolation", "AccessDenied")}
RADIO, SERVICE = "radio_off", "synthetic_service_denial"
EXCEPTIONS = {("windows", "adapter_absent"), ("macos", "adapter_absent"), ("macos", SERVICE)}


def _iso(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat().replace("+00:00", "Z")


def _powershell(script, *args):
    return ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
            str(ACCEPTANCE / "windows" / script), *args]


def _read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}


class Conditions:
    def __init__(self, family, run, clock=time.time, sleep=time.sleep, scratch=None, radio_app=None, verify_app=None,
                 spawn=subprocess.Popen):
        self.family, self.run, self.clock, self.sleep, self.spawn = family, run, clock, sleep, spawn
        self.scratch = Path(scratch or ".")
        self.radio_app = Path(radio_app) if radio_app else None
        self.verify_app = verify_app or self._verify_identity
        self.hint, self.holder, self.reads, self.checks = None, None, 0, 0

    def set_target(self, hint):
        """The `platform_hint` of phone A, whose service the holder takes. It is private."""
        self.hint = hint

    def prime(self):
        """Open the radio program once, so that its app registration exists before the first snapshot."""
        if self.family == "macos":
            self._radio("read")

    def apply(self, name):
        if (self.family, name) in EXCEPTIONS:
            raise Blocked(f"{name} on {self.family} is an owner exception; it is not made or imitated")
        if name == RADIO:
            self._apply_radio()
        elif name == SERVICE:
            self._apply_service()
        else:
            raise Blocked(f"no such condition: {name}")

    def restore(self, name):
        if name == RADIO:
            self._radio("on")
        elif name == SERVICE:
            self._release()

    def verify_restored(self, name):
        if name == RADIO:
            return self._radio("read") == "on"
        return self.holder is None or self.holder.poll() is not None

    def native_code(self, name):
        if name == RADIO:
            value = self._radio("read")
            code = ("RadioState", "radio.ps1") if self.family == "windows" else \
                ("IOBluetoothPreferenceGetControllerPowerState", "radio.c in the approved test app")
        else:
            value, code = self._probe(), ("GattOpenStatus", "a separate process, service-holder.ps1")
        if value not in FITTING_CODES["radio" if name == RADIO else "service"]:
            raise Blocked(f"the native code {value!r} does not fit the condition {name}")
        return {"value": value, "name": code[0], "source": code[1], "read_at": _iso(self.clock())}

    # -- radio ------------------------------------------------------------------------------------------------------
    def _apply_radio(self):
        self._radio("off")
        if self._radio("read") != "off":
            self._radio("on")
            raise Blocked("radio off did not take effect; the radio was switched on again")

    def _radio(self, action):
        """Runs one action and returns the state: "on" or "off"."""
        state = self._windows_radio(action) if self.family == "windows" else self._mac_radio(action)
        if state not in ("on", "off"):
            raise Blocked(f"the radio program gave no usable state for {action!r}")
        return state

    def _windows_radio(self, action):
        code, out, _ = self.run(_powershell("radio.ps1", "-Action", action))
        if code != 0:
            raise Blocked(f"radio.ps1 failed (rc {code})")
        try:
            return json.loads(out)["state"].lower()
        except (ValueError, KeyError, TypeError, AttributeError):
            raise Blocked("radio.ps1 output is not interpretable")

    def _verify_identity(self, app):
        from . import macid

        self.checks += 1  # the certificates are extracted into a new folder each time
        macid.read_signing(app / "Contents" / "MacOS" / "veles-native-host", self.run, self.scratch / f"radio-certs-{self.checks}")

    def _mac_radio(self, action):
        """Only inside the approved test app, started through LaunchServices; anything else asks for a permission."""
        if self.radio_app is None or self.radio_app.name != RADIO_APP:
            raise Blocked(f"the radio program has to be inside {RADIO_APP} ({APPROVED_BUNDLE_ID})")
        self.verify_app(self.radio_app)
        self.reads += 1
        result = self.scratch / f"radio-{self.reads}.txt"
        result.unlink(missing_ok=True)
        try:
            code, _, _ = self.run(["open", "-n", "-W", str(self.radio_app), "--args", action, str(result)])
        except subprocess.TimeoutExpired:
            raise Blocked("the radio program did not end; a permission question may be open on the Mac")
        if code != 0:
            raise Blocked(f"open failed (rc {code})")
        deadline = self.clock() + RESULT_WAIT_S
        while not result.exists():
            if self.clock() >= deadline:
                raise Blocked("the radio program wrote no result file")
            self.sleep(0.2)
        return result.read_text().strip()

    # -- held service (Windows) ---------------------------------------------------------------------------------------
    def _files(self):
        return {name: self.scratch / f"holder-{name}.private.json" for name in ("hint", "status", "release", "probe")}

    def _holder_argv(self, mode, out):
        files, work = self._files(), self.scratch / "holder-build"
        work.mkdir(exist_ok=True)
        return _powershell("service-holder.ps1", "-Mode", mode, "-Input", str(files["hint"]), "-Output", str(out),
                           "-Release", str(files["release"]), "-WorkDir", str(work))

    def _apply_service(self):
        if not self.hint:
            raise Blocked("the hint of phone A is not known; the holder has no target")
        files = self._files()
        files["release"].unlink(missing_ok=True)
        files["hint"].write_text(json.dumps({"platform_hint": self.hint}), encoding="utf-8")  # removed at release
        self.holder = self.spawn(self._holder_argv("hold", files["status"]))
        self._await_held(files["status"])

    def _await_held(self, status):
        deadline = self.clock() + HOLDER_WAIT_S
        while True:
            record = _read_json(status)
            if record.get("status") == "HELD":
                return
            if record.get("status") == "ERROR" or self.holder.poll() is not None or self.clock() >= deadline:
                self._release()
                raise Blocked(f"the holder did not report HELD (status {record.get('status')!r}, {record.get('error_type')}, "
                              f"{record.get('error_script')} line {record.get('error_line')}, {record.get('detail')})")
            self.sleep(0.2)

    def _probe(self):
        files = self._files()
        code, _, _ = self.run(self._holder_argv("probe", files["probe"]))
        status = _read_json(files["probe"]).get("open_status")
        if code != 0 or not status:
            raise Blocked("the open status of the held service could not be read")
        return status

    def _release(self):
        files = self._files()
        if self.holder is not None and self.holder.poll() is None:
            files["release"].write_text("release", encoding="utf-8")
            deadline = self.clock() + HOLDER_WAIT_S
            while self.holder.poll() is None and self.clock() < deadline:
                self.sleep(0.2)
            if self.holder.poll() is None:
                self.holder.terminate()
        for path in files.values():
            path.unlink(missing_ok=True)
        shutil.rmtree(self.scratch / "holder-build", ignore_errors=True)

"""Builds the rig, the probes and the launch of one run from the private rig configuration (design D4)."""
import json
import os
import shutil
import stat
import sys
import tempfile
from pathlib import Path

from . import census, conditions, fixture, ids, macdiff, probes, rig as rig_mod, winaudit
from .chrome import ChromeSession, clean_env
from .errors import Blocked, Refused
from .registration import WORK_PREFIX
from .relay import RelayTap

REQUIRED = (*rig_mod.CONFIG_KEYS, "private_key")
OPTIONAL = ("package", "expected_apk_sha256", "audit_exchange", "relay", "radio_app", "baseline_result")
RELAY_FOLDER = "relay"
RELAY_PROGRAM = "pipe-relay"
EXT_DIR = Path(__file__).resolve().parents[2] / "acceptance" / "driver-extension"


class RigSetup:
    def __init__(self, doc):
        self.doc = doc
        try:
            self.private_key = bytes.fromhex(doc["private_key"])
        except (ValueError, TypeError):
            raise Refused("rig configuration: private_key must be hexadecimal")

    @classmethod
    def load(cls, path):
        path = Path(path)
        if os.name != "nt" and stat.S_IMODE(path.stat().st_mode) & 0o077:
            raise Refused("rig configuration is readable by others; make it private (chmod 600)")
        doc = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(doc, dict):
            raise Refused("rig configuration must be one JSON object")
        unknown = sorted(set(doc) - set(REQUIRED) - set(OPTIONAL))
        missing = sorted(set(REQUIRED) - set(doc))
        if unknown or missing:
            raise Refused(f"rig configuration: unknown keys {unknown}, missing keys {missing}")
        return cls(doc)

    def build(self, family, run, scratch=None, commit=None):
        """The keyword arguments of `execute_case`. `run` is the read-only command runner of the adapter probe."""
        phone_rig = rig_mod.build_phone_rig(self.doc, self.private_key, scratch or os.getcwd())
        counters = fixture.LinkCounters(phone_rig)
        phone_rig.capacity_probe, phone_rig.gatt_write_probe = counters.capacity, counters.writes
        phone_rig.unrelated_advertiser = fixture.UnrelatedAdvertiser()
        phone_rig.conditions = conditions.Conditions(family, run, scratch=scratch, radio_app=self.doc.get("radio_app"))
        return {"rig": phone_rig, "pipe_tap": None, "windows_census": census.Census(family, run),
                "write_monitor": _write_monitor_factory(self.doc, commit, run, phone_rig.conditions),
                "adapter": lambda fam, adapter_run: probes.adapter_context(fam, adapter_run)}


def _write_monitor_factory(doc, commit, run, switches):
    """Makes the write monitor once the run has its work folder: the audit log on Windows (only when its monitor's
    exchange folder is configured), a comparison on macOS, whose control run is required."""
    def make(family, case, work, host):
        if family == "windows" and case["kind"] == "chrome" and doc.get("audit_exchange"):
            return winaudit.AuditMonitor(winaudit.AuditClient(doc["audit_exchange"]), work, host)
        if family != "macos" or case["kind"] != "chrome":
            return None
        path = doc.get("baseline_result")
        if not path:
            raise Blocked("no control run result: the rig configuration needs baseline_result")
        names = macdiff.load_baseline(path, commit, "macos")
        if "radio_off" in case.get("required_actions", ()):
            switches.prime()  # the radio app's registration must exist before the first snapshot
        return macdiff.MacWriteMonitor(host, work, Path.home(), tempfile.gettempdir(), run, names)
    return make


def baseline(host, chrome, out, commit, run, temp_root=None, home=None, user_tmp=None, session_factory=ChromeSession):
    """The control run of macOS: Chrome with the extension and the connector page, no native connect (design D9)."""
    home = Path(home or Path.home())
    work = Path(tempfile.mkdtemp(prefix=WORK_PREFIX, dir=temp_root))
    try:
        monitor = macdiff.MacWriteMonitor(host, work, home, user_tmp or tempfile.gettempdir(), run, set())

        def browse(env):
            session = session_factory(chrome, work, str(home), {**clean_env(os.environ), **env})
            try:
                session.start()
                session.load_extension(str(EXT_DIR))
                ext_id, _ = ids.read_extension_identity(EXT_DIR)
                session.open_page(f"chrome-extension://{ext_id}/connector.html")
            finally:
                session.dispose()
        return macdiff.baseline_run(monitor, browse, out, commit)
    finally:
        shutil.rmtree(work, ignore_errors=True)


class Launch:
    """What Chrome starts: the bridge itself, or the recording relay in front of it."""

    def __init__(self, kind, host, relay=None, anchored_sha256=None):
        self.kind, self.host, self.relay, self.anchored_sha256 = kind, Path(host), relay, anchored_sha256
        self.path, self.tap, self.sha256 = self.host, None, None

    @property
    def relay_exe(self):
        """The relay that Chrome starts, or None."""
        return self.path if self.kind == "relay" else None

    @property
    def program(self):
        """The file name that the test manifest may name."""
        return RELAY_PROGRAM if self.kind == "relay" else "veles-native-host"

    def block(self):
        relay_path = str(self.path) if self.kind == "relay" else None
        return {"kind": self.kind, "relay_path": relay_path, "relay_sha256": self.sha256}

    def prepare(self, work, sha256_of, clock=None, sleep=None):
        """For a relay: a fresh copy in the work folder, with its configuration and log folder."""
        if self.kind != "relay":
            return
        folder = Path(work) / RELAY_FOLDER
        (folder / "logs").mkdir(parents=True, mode=0o700)
        self.path = folder / Path(self.relay).name
        shutil.copy2(self.relay, self.path)
        self.sha256 = sha256_of(self.path)
        if self.sha256 != self.anchored_sha256:
            raise Refused("the relay differs from the anchored sha256")
        (folder / "relay.conf").write_text(f"{self.host}\n{folder / 'logs'}\n", encoding="utf-8")
        self.tap = RelayTap(folder / "logs", **{k: v for k, v in (("clock", clock), ("sleep", sleep)) if v})


def _family():
    if os.name == "nt":
        return "windows"
    return "macos" if sys.platform == "darwin" else None


def driver_options(rig_config, launch, run, temp_root, commit=None):
    """The options of `execute_case` that the command line and the rig configuration give."""
    if not rig_config:
        return {"launch": launch}
    setup = RigSetup.load(rig_config)
    built = setup.build(_family(), run, scratch=tempfile.mkdtemp(dir=temp_root), commit=commit)
    return {**built, "launch": launch, "relay": setup.doc.get("relay"), "key": setup.private_key}


def launch_for(case, kind, host, relay, anchor):
    """The launch of one case. A relay is refused outside the cases with an abrupt end."""
    if case["kind"] != "chrome":
        return Launch("direct", host)
    if kind != "relay":
        return Launch("chrome_direct", host)
    if case.get("pipe_tap") != "relay_companion":
        raise Refused(f"case {case['id']} does not use the relay")
    if not relay:
        raise Refused("--launch relay needs the relay path in the rig configuration")
    anchored = anchor.get("relay_sha256")
    if not anchored:
        raise Refused("the anchor does not hold the relay's sha256 (--emit-anchor --relay-sha256)")
    return Launch("relay", host, relay, anchored)

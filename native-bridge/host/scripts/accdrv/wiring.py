"""Builds the rig, the probes and the launch of one run from the private rig configuration (design D4)."""
import json
import os
import shutil
import stat
import tempfile
from pathlib import Path

from . import fixture, probes, rig as rig_mod
from .errors import Refused
from .relay import RelayTap

REQUIRED = (*rig_mod.CONFIG_KEYS, "private_key")
OPTIONAL = ("package", "expected_apk_sha256", "audit_exchange", "relay", "radio_app", "baseline_result")
RELAY_FOLDER = "relay"
RELAY_PROGRAM = "pipe-relay"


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

    def build(self, family, run, scratch=None):
        """The keyword arguments of `execute_case`. `run` is the read-only command runner of the adapter probe."""
        phone_rig = rig_mod.build_phone_rig(self.doc, self.private_key, scratch or os.getcwd())
        counters = fixture.LinkCounters(phone_rig)
        phone_rig.capacity_probe, phone_rig.gatt_write_probe = counters.capacity, counters.writes
        phone_rig.unrelated_advertiser = fixture.UnrelatedAdvertiser()
        return {"rig": phone_rig, "pipe_tap": None, "windows_census": None, "write_monitor": None,
                "adapter": lambda fam, adapter_run: probes.adapter_context(fam, adapter_run)}


class Launch:
    """What Chrome starts: the bridge itself, or the recording relay in front of it."""

    def __init__(self, kind, host, relay=None, anchored_sha256=None):
        self.kind, self.host, self.relay, self.anchored_sha256 = kind, Path(host), relay, anchored_sha256
        self.path, self.tap, self.sha256 = self.host, None, None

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


def driver_options(rig_config, launch, run, temp_root):
    """The options of `execute_case` that the command line and the rig configuration give."""
    if not rig_config:
        return {"launch": launch}
    setup = RigSetup.load(rig_config)
    built = setup.build(None, run, scratch=tempfile.mkdtemp(dir=temp_root))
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

"""Every case of the list, run through the real case runner with a fake world: phones, radio, monitors, relay (design D12).

It proves that the list, the action table and the rig fit together: no case names an action nobody handles, and no order of
actions makes a later step impossible. It proves nothing about a real device.
"""
import json
import sys
import types
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import test_rig as T  # noqa: E402
from accdrv import fixture as F, lifecycle  # noqa: E402
from accdrv.errors import Blocked  # noqa: E402

REFUSED = {"windows.A.error-no-adapter", "macos.A.error-no-adapter", "macos.A.error-service-denial"}  # owner exceptions
HINT = "winrt:0123456789ab:1"


class Radio(T.Conditions):
    """The radio and the holder: what the bridge would report when they act."""

    def __init__(self, world, chrome, family):
        super().__init__(world, codes=["off"])
        self.chrome, self.family = chrome, family

    def apply(self, name):
        if name == "adapter_absent" or (name, self.family) == ("synthetic_service_denial", "macos"):
            raise Blocked(f"{name} is an owner exception")
        super().apply(name)
        if name == "radio_off":
            self.world.events += [{"message": {"type": "scan_state", "status": "stopped", "scan_handle": self.chrome.scan}}]
            self.world.events += [{"message": {"type": "disconnected", "connection_handle": c}} for c in self.world.conn_slot]



class CaseChrome(T.WorldChrome):
    """Adds what the list asks for beyond the rig's own tests: a new session after a disconnect, and a held service."""

    proc = types.SimpleNamespace(pid=77)

    def __init__(self, observer, world):
        super().__init__(observer, world)
        self.scan, self.ended, self.reopened = None, False, False

    def close_tab(self, target):
        self._release_links()  # any end of the port is an end of input for the bridge
        return super().close_tab(target)

    def browser_close(self):
        self._release_links()
        super().browser_close()

    def js(self, session, expr, timeout=60):
        if expr == "velesAcceptance.closePort()":
            self.ended = True
        if "connect(" in expr and "connectDevice" not in expr and self.ended:
            self.reopened = True
            self.observer.gone = False
            return {"opened_at": "x"}
        if self.reopened:
            return self.again(expr)
        if "platform_hint" in expr:
            if self.world.condition:  # refused only while another program holds the service
                return {"type": "error", "code": "connect_failed", "stage": "service_open", "recoverability": "retryable"}
            return {"type": "connected", "connection_handle": "conn-recovered"}
        reply = super().js(session, expr, timeout)
        return self.seen(expr, reply)

    def seen(self, expr, reply):
        if "startScan(" in expr and isinstance(reply, dict) and reply.get("status") == "started":
            self.scan = reply["scan_handle"]
        if "connectDevice(" in expr and isinstance(reply, dict) and reply.get("type") == "connected":
            reply = {**reply, "platform_hint": HINT}
        return reply

    def again(self, expr):
        if "hello()" in expr:
            return {"type": "ready"}
        if "startScan(" in expr:
            return {"type": "scan_state", "status": "started", "scan_handle": "scan-new"}
        if "drainEvents()" in expr:
            return [{"at": 1, "message": {"type": "device_found", "device_handle": "dev-new", "scan_handle": "scan-new"}}]
        if '"dev-new"' in expr:
            return {"type": "connected", "connection_handle": "conn-new"}
        if "shutdown()" in expr:
            self.observer.gone = True
            return {"type": "shutdown_complete"}
        if "snapshot()" in expr:
            return {"portOpen": False, "disconnect": {"at": "t", "message": None}}
        return {"type": "error", "code": "unknown_handle", "stage": "admission"}


class Monitor:
    env = {}

    def __init__(self, platform):
        self.covers = ("no_filesystem_write_outside_test_dirs",) + (
            ("no_registry_write_outside_test_manifest",) if platform == "windows" else ("no_launchservices_registration_change",))
        self.word = "none_observed" if platform == "windows" else "none_left_in_compared_places"

    def start(self):
        pass

    def observe(self):
        return {name: (self.word, {}) for name in self.covers}


class Tap:
    def bind(self, pid):
        pass

    def last_json(self):
        return {"last_frame": {"type": "shutdown_complete"}, "frames": 1, "rest_bytes": 0}

    def stdout_closed(self):
        return {"stdout_eof": True}

    def exit_code(self):
        return {"exit_code": 0}


class EveryCase(T.RigBase):
    def run_one(self, case):
        self.world = T.World()
        self.world.telemetry = True
        self.world.other_advertiser = True  # an unrelated device for the scanning cases
        if case["phones"] == "A":
            self.world.phones["B"]["ready"] = False  # only phone A runs its fixture
        observer = T.ScriptedObserver("h")
        chrome = CaseChrome(observer, self.world)
        cfg = rig_config(case)
        rig = self.make_rig(cfg, conditions=Radio(self.world, chrome, case["platform"]))
        counters = F.LinkCounters(rig, clock=self.world.clock_s, sleep=self.world.sleep)
        rig.capacity_probe, rig.gatt_write_probe = counters.capacity, counters.writes
        rig.link_failer = lambda slot: self.world.drop_link(slot)
        rig.unrelated_advertiser = F.UnrelatedAdvertiser()
        ctx, _ = self.ctx(case["id"], rig, observer=observer, chrome=chrome, write_monitor=Monitor(case["platform"]),
                          pipe_tap=Tap() if case.get("pipe_tap") else None)
        return lifecycle.run_case(ctx, T.RecordingRegistration())

    def test_every_chrome_case_ends_as_measured_or_is_refused_as_an_owner_exception(self):
        for case_id, case in T.CASES.items():
            if case["kind"] != "chrome":
                continue
            with self.subTest(case=case_id):
                doc = self.run_one(case)
                why = (doc.get("blocker"), doc.get("failures"))
                if case_id in REFUSED:
                    self.assertEqual(doc["declared_status"], "BLOCKED", why)
                    self.assertIn("owner exception", doc["blocker"])
                else:
                    self.assertEqual(doc["declared_status"], "MEASURED", why)


def rig_config(case):
    serials = T.SERIALS if len(case["phones"]) == 2 else {"A": T.SERIALS["A"]}
    return T.R.RigConfig(serials, T.EXPECTED_CERT, run_id="r1")


if __name__ == "__main__":
    unittest.main()

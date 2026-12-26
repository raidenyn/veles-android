import json
import unittest

from otp27 import tools
from otp27.scenario import play
from otp27.trace import Trace, judge_run

CODE, DEVICE_ID, FINGERPRINT = "482913", "ab" * 16, "0A1B 2C3D 4E5F"


class Phone:
    def __init__(self):
        self.events = ["a", "b", "c", "d", "e"]
        self.peer = None
        self.wrong = {}

    def fresh_with_sharing(self):
        pass

    def open_window(self):
        return CODE

    def peer_state(self):
        return self.peer

    def fingerprint(self):
        return self.wrong.get("fingerprint", FINGERPRINT.replace(" ", "").lower())

    def seed(self):
        return self.wrong.get("seed", self.events)

    def schedule_push(self):
        pass

    def acknowledged(self, event):
        return self.wrong.get("acknowledged", True)

    def revoke(self, installation_id):
        return self.wrong.get("revoke", True)


class Watch:
    def __init__(self, phone):
        self.phone = phone
        self.asked = []
        self.wrong = {}
        self.sessions = 0
        self.mtu = 0

    def ask(self, do, **fields):
        self.asked.append(do)
        reply = self.wrong.get(do)
        if isinstance(reply, Exception):
            raise reply
        return {**getattr(self, f"_{do}")(**fields), **(reply or {})}

    def _hello(self):
        return {"installation_id": DEVICE_ID}

    def _connect(self, mtu):
        self.mtu = mtu
        return {"mtu": mtu, "found_ms": 5}

    def _enroll(self, code):
        if code != CODE:
            return {"state": "idle", "failed": True, "peers": 0, "ended_by": None, "fingerprint": None}
        self.phone.peer = "ACTIVE"
        return {"state": "active", "failed": False, "peers": 1, "ended_by": "client", "fingerprint": FINGERPRINT}

    def _session(self):
        self.sessions += 1
        return {"class": "FULL", "prefix_changed": None if self.sessions == 1 else True}

    def _pull(self):
        return {"count": 5, "events": list("edcba"), "bytes": 445, "fragments": 3}

    def _push(self):
        return {"event": "a", "lifetime": 600}

    def _ack(self):
        return {}

    def _rejected(self):
        return {"frame_type": 15, "protected_records": 0, "closed": True}

    def _disconnect(self):
        return {}


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        self.now += 0.5
        return self.now


def scenario(phone=None, watch=None):
    phone = phone or Phone()
    watch = watch or Watch(phone)
    lines = []
    trace = Trace(lines.append, Clock())
    trace.step("booted", api=36, seconds=30)
    return play(phone, watch, trace), "".join(lines), watch


class PlayTest(unittest.TestCase):
    def test_a_good_run_passes_the_judge(self):
        outcome, text, _ = scenario()
        self.assertEqual((outcome.passed, outcome.failed_step), (True, None))
        self.assertTrue(judge_run(text).passed, judge_run(text).problems)

    def test_the_trace_holds_no_secret_and_the_secrets_are_listed(self):
        outcome, text, _ = scenario()
        for secret in (CODE, DEVICE_ID, FINGERPRINT, FINGERPRINT.replace(" ", "")):
            self.assertIn(secret, outcome.secrets)
            self.assertNotIn(secret, text)

    def test_each_failing_step_ends_the_run_with_its_name(self):
        boom = tools.ToolError(f"boom {CODE}")
        cases = {
            "sharing": lambda p, w: setattr(p, "fresh_with_sharing", self.raising(tools.ToolError("boom"))),
            "connected": lambda p, w: w.wrong.update(connect={"mtu": 100}),
            "wrong-code": lambda p, w: setattr(p, "peer_state", lambda: "ACTIVE"),
            "enrolled": lambda p, w: p.wrong.update(fingerprint="ffff"),
            "session": lambda p, w: w.wrong.update(session=boom),
            "pulled": lambda p, w: p.wrong.update(seed=["x"]),
            "pushed": lambda p, w: p.wrong.update(acknowledged=False),
            "revoked": lambda p, w: p.wrong.update(revoke=False),
            "rejected": lambda p, w: w.wrong.update(rejected={"frame_type": 3}),
        }
        for step, spoil in cases.items():
            with self.subTest(step=step):
                phone = Phone()
                watch = Watch(phone)
                spoil(phone, watch)
                outcome, text, _ = scenario(phone, watch)
                self.assertEqual((outcome.passed, outcome.failed_step), (False, step))
                last = json.loads(text.splitlines()[-1])
                self.assertEqual((last["step"], last["at"]), ("failed", step))
                self.assertNotIn(CODE, text)

    def test_the_second_session_names_itself_too(self):
        phone = Phone()
        watch = Watch(phone)
        watch.wrong["session"] = {"prefix_changed": None}
        outcome, _, _ = scenario(phone, watch)
        self.assertEqual(outcome.failed_step, "session")

    def test_an_interrupt_passes_through(self):
        phone = Phone()
        phone.fresh_with_sharing = self.raising(KeyboardInterrupt())
        with self.assertRaises(KeyboardInterrupt):
            scenario(phone)

    def test_the_first_enrollment_uses_another_code(self):
        _, _, watch = scenario()
        self.assertEqual(watch.asked.count("enroll"), 2)

    @staticmethod
    def raising(error):
        def call(*args):
            raise error

        return call

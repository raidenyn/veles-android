import unittest
from pathlib import Path

from otp27 import tools
from otp27.phone import Missing, Phone, nodes

FIXTURES = Path(__file__).parent / "fixtures"


def screen(name):
    return (FIXTURES / f"{name}.xml").read_text()


class Device:
    """A fake `adb`: the screens shown in turn, the broadcast answers and the probe log."""

    def __init__(self, *screens, answer="", log=()):
        self.screens = [screen(name) if name else "" for name in screens]
        self.answer = answer
        self.log = list(log)
        self.calls = []
        self.on_broadcast = []

    def __call__(self, *argv):
        self.calls.append(argv)
        joined = " ".join(argv)
        if "uiautomator" in joined:
            return self._dump()
        if argv[0] == "logcat" and "-d" in argv:
            return "".join(f"{line}\n" for line in self.log)
        if "broadcast" in argv:
            self.log += self.on_broadcast
            return f'Broadcast completed: result=0, data="{self.answer}"\n'
        return ""

    def _dump(self):
        text = self.screens.pop(0) if len(self.screens) > 1 else self.screens[0]
        if not text:
            raise tools.ToolError("uiautomator failed")
        return text

    def ran(self, *words):
        return [argv for argv in self.calls if all(word in " ".join(argv) for word in words)]


def phone(device):
    return Phone(device, lambda seconds: None)


class NodesTest(unittest.TestCase):
    def test_text_checked_and_bounds(self):
        found = nodes(screen("connections-on"))
        switch = next(node for node in found if node.bounds == (32, 312, 688, 408))
        self.assertTrue(switch.checked)
        self.assertIn("On. Paired devices nearby can connect.", [node.text for node in found])


class SharingTest(unittest.TestCase):
    def test_fresh_state_scrolls_to_the_entry_and_turns_sharing_on(self):
        device = Device("home", "home", "home-scrolled", "connections-off", "connections-on")
        phone(device).fresh_with_sharing()
        self.assertTrue(device.ran("pm clear me.nagaev.veles.debug"))
        self.assertTrue(device.ran("pm grant", "BLUETOOTH_ADVERTISE"))
        self.assertTrue(device.ran("input swipe"))
        self.assertIn(("shell", "input", "tap", "188", "934"), device.calls)
        self.assertIn(("shell", "input", "tap", "292", "360"), device.calls)

    def test_a_missing_element_raises_with_its_text_after_six_attempts(self):
        device = Device("home")
        with self.assertRaises(Missing) as raised:
            phone(device).fresh_with_sharing()
        self.assertIn("Desktop Sharing", str(raised.exception))
        self.assertEqual(len(device.ran("uiautomator")), 6)

    def test_a_failed_dump_is_tried_again(self):
        device = Device("", "home-scrolled", "connections-off", "connections-on")
        phone(device).fresh_with_sharing()

    def test_install_keeps_the_screen_on(self):
        device = Device("home")
        phone(device).install("/work/app.apk")
        self.assertTrue(device.ran("install -r -g /work/app.apk"))
        self.assertTrue(device.ran("svc power stayon true"))


class WindowTest(unittest.TestCase):
    def test_reads_the_code(self):
        device = Device("debug-open", answer="pairing window open")
        self.assertEqual(phone(device).open_window(), "000000")
        self.assertTrue(device.ran("me.nagaev.veles.debugpairing.START"))

    def test_an_unavailable_window_raises(self):
        with self.assertRaises(tools.ToolError):
            phone(Device("debug-open", answer="pairing window unavailable")).open_window()

    def test_no_code_on_screen_raises_without_one(self):
        with self.assertRaises(Missing) as raised:
            phone(Device("debug-closed", answer="pairing window open")).open_window()
        self.assertNotRegex(str(raised.exception), r"\d{6}")


class PeerTest(unittest.TestCase):
    def test_state_of_the_row(self):
        self.assertEqual(phone(Device("debug-peer")).peer_state(), "ACTIVE")

    def test_none_only_with_the_empty_text(self):
        self.assertIsNone(phone(Device("debug-closed")).peer_state())

    def test_neither_row_nor_empty_text_raises(self):
        for name in ("debug-scrolled-away", "debug-peers-failed"):
            with self.subTest(name=name), self.assertRaises(Missing):
                phone(Device(name)).peer_state()

    def test_fingerprint(self):
        self.assertEqual(phone(Device("debug-fingerprint")).fingerprint(), "0" * 64)
        self.assertIsNone(phone(Device("debug-closed")).fingerprint())


SEEDED = "12-26 D/VelesProbe: elapsed=1 seeded count=5 markers=VA,VB,VC,VD,VE events=a1,b2,c3,d4,e5"


class ProbeTest(unittest.TestCase):
    def test_seed_returns_the_new_events(self):
        old = "12-26 D/VelesProbe: elapsed=0 seeded count=5 markers=X events=00,00,00,00,00"
        device = Device("home", answer="gate-b seed ok lifetimes=600,600,600,600,600", log=[old])
        device.on_broadcast = [SEEDED]
        self.assertEqual(phone(device).seed(), ["a1", "b2", "c3", "d4", "e5"])

    def test_refused_broadcasts_raise(self):
        with self.assertRaises(tools.ToolError):
            phone(Device("home", answer="gate-b seed refused")).seed()
        with self.assertRaises(tools.ToolError):
            phone(Device("home", answer="gate-b schedule refused delay=1")).schedule_push()

    def test_acknowledged_wants_a_line_after_the_schedule(self):
        line = "12-26 D/VelesProbe: elapsed=2 ack event=a1"
        device = Device("home", answer="gate-b schedule ok delay=1", log=[line])
        driver = phone(device)
        driver.schedule_push()
        self.assertFalse(driver.acknowledged("a1"))
        device.log.append("12-26 D/VelesProbe: elapsed=3 ack event=a1")
        self.assertTrue(driver.acknowledged("a1"))

    def test_revoke_waits_for_the_line(self):
        device = Device("home")
        device.on_broadcast = ["12-26 D/VelesProbe: revoked peer=abcdef01"]
        self.assertTrue(phone(device).revoke("abcdef0123456789"))
        self.assertTrue(device.ran("REVOKE_PEER", "--es id abcdef0123456789"))
        self.assertFalse(phone(Device("home")).revoke("abcdef0123456789"))

    def test_the_probe_log_keeps_lines_that_left_the_buffer(self):
        device = Device("home", log=["one"])
        driver = phone(device)
        driver.probe_log()
        device.log = ["two"]
        self.assertEqual(driver.probe_log(), "one\ntwo\n")

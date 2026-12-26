"""The phone, driven over adb: the app's screens by their text, its debug broadcasts and its log."""

import re
import xml.etree.ElementTree as ElementTree
from dataclasses import dataclass

from otp27 import tools

PACKAGE = "me.nagaev.veles.debug"
SCREEN = f"{PACKAGE}/me.nagaev.veles.debugpairing.PairingDebugScreen"
PAIRING = f"{PACKAGE}/me.nagaev.veles.debugpairing.PairingDebugReceiver"
PROBE = f"{PACKAGE}/me.nagaev.veles.debugprobe.ProbeReceiver"
PERMISSIONS = ("POST_NOTIFICATIONS", "BLUETOOTH_CONNECT", "BLUETOOTH_ADVERTISE")
SHARING = "Desktop Sharing"
SWITCH = "Share with paired devices"
SHARING_ON = "On. Paired devices nearby can connect."
NO_PEERS = "No trusted peers"
LABEL = "Watch"
ATTEMPTS = 6
_DUMP = "rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml >/dev/null; cat /sdcard/u.xml"


class Missing(Exception):
    """An element or a line that did not appear; the message holds only fixed text."""


@dataclass(frozen=True)
class Node:
    text: str
    checked: bool
    bounds: tuple


def nodes(dump):
    found = []
    for element in ElementTree.fromstring(dump[dump.index("<"):]).iter("node"):
        bounds = tuple(int(number) for number in re.findall(r"\d+", element.get("bounds", "")))
        found.append(Node(element.get("text", ""), element.get("checked") == "true", bounds))
    return found


def _matching(pattern):
    def match(shown):
        for node in shown:
            found = re.search(pattern, node.text)
            if found:
                return node, found
        return None

    return match


class Phone:
    def __init__(self, adb, pause):
        self._adb = adb
        self._pause = pause
        # Insertion ordered, so that lines which left the device's buffer are kept.
        self._lines = {}
        self._pushed_at = 0

    def install(self, apk):
        self._adb("install", "-r", "-g", apk)
        self._adb("shell", "svc", "power", "stayon", "true")
        self._adb("logcat", "-G", "4M")

    # Screens

    def _dump(self):
        try:
            return nodes(self._adb("shell", _DUMP))
        except (tools.ToolError, ValueError, ElementTree.ParseError):
            return []

    def _find(self, match, what):
        for attempt in range(ATTEMPTS):
            if attempt >= 2:
                self._adb("shell", "input", "swipe", "360", "1000", "360", "300", "200")
            found = match(self._dump())
            if found is not None:
                return found
            self._pause(1)
        raise Missing(what)

    def _wait_text(self, text):
        return self._find(_matching(f"^{re.escape(text)}$"), text)[0]

    def _tap(self, text):
        left, top, right, bottom = self._wait_text(text).bounds
        self._adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    def fresh_with_sharing(self):
        self._adb("shell", "pm", "clear", PACKAGE)
        for permission in PERMISSIONS:
            self._adb("shell", "pm", "grant", PACKAGE, f"android.permission.{permission}")
        self._adb("shell", "monkey", "-p", PACKAGE, "1")
        self._tap(SHARING)
        self._tap(SWITCH)
        self._wait_text(SHARING_ON)

    def _show_pairing(self):
        """A fresh instance of the screen, so that it starts at the top."""
        self._adb("shell", "am", "start", "--activity-clear-top", "-n", SCREEN)
        self._pause(1)

    def open_window(self):
        self._expect("me.nagaev.veles.debugpairing.START", PAIRING, "pairing window open")
        self._show_pairing()
        return self._find(_matching(r"^Pairing code: (\d{6})$"), "the pairing code")[1][1]

    def peer_state(self):
        def match(shown):
            row = _matching(rf"^{LABEL} · ([A-Z_]+) · ")(shown)
            if row:
                return row[1][1]
            return "" if _matching(f"^{NO_PEERS}$")(shown) else None

        self._show_pairing()
        return self._find(match, f"the peer row or {NO_PEERS!r}") or None

    def fingerprint(self):
        self._show_pairing()
        try:
            return self._find(_matching(r"^Pairing fingerprint: (.+)$"), "the fingerprint")[1][1]
        except Missing:
            return None

    # Broadcasts and the probe log

    def _broadcast(self, action, component, *extras):
        flags = [part for key, value in extras for part in ("--es", key, value)]
        return self._adb("shell", "am", "broadcast", "-a", action, "-n", component, *flags)

    def _expect(self, action, component, answer, *extras):
        if f'data="{answer}"' not in self._broadcast(action, component, *extras):
            raise tools.ToolError(f"{action} did not answer {answer!r}")

    def _probe(self, action, *extras):
        return self._broadcast(f"{PACKAGE}.{action}", PROBE, *extras)

    def _read_log(self):
        self._lines.update(dict.fromkeys(self._adb("logcat", "-d", "-v", "time", "-s", "VelesProbe").splitlines()))
        return list(self._lines)

    def _wait_line(self, pattern, after, what):
        for _ in range(ATTEMPTS * 2):
            for line in self._read_log()[after:]:
                found = re.search(pattern, line)
                if found:
                    return found
            self._pause(1)
        raise Missing(what)

    def seed(self):
        mark = len(self._read_log())
        answer = "gate-b seed ok lifetimes=600,600,600,600,600"
        self._expect(f"{PACKAGE}.GATE_B_SEED", PROBE, answer)
        return self._wait_line(r"seeded count=5 .*events=([0-9a-f,]+)", mark, "the seeded line")[1].split(",")

    def schedule_push(self):
        self._pushed_at = len(self._read_log())
        self._expect(f"{PACKAGE}.GATE_B_SCHEDULE_PUSH", PROBE, "gate-b schedule ok delay=1", ("delay", "1"))

    def acknowledged(self, event):
        try:
            self._wait_line(rf"ack event={event}\b", self._pushed_at, "the acknowledgement")
        except Missing:
            return False
        return True

    def revoke(self, installation_id):
        mark = len(self._read_log())
        self._probe("REVOKE_PEER", ("id", installation_id))
        try:
            self._wait_line(rf"revoked peer={installation_id[:8]}", mark, "the revocation")
        except Missing:
            return False
        return True

    def probe_log(self):
        return "".join(f"{line}\n" for line in self._read_log())

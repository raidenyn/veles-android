"""Every window of some processes: visible, hidden and message-only (design D10). Never a title.

A window that the driver knows is looked for by the same call; without it an empty list would prove nothing.
"""
import json
import os
from contextlib import contextmanager
from typing import NamedTuple

from .errors import Blocked

MAC_SCRIPT = (
    "ObjC.import('CoreGraphics');"
    "const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID)));"
    "JSON.stringify(list.map(w => ({pid: w.kCGWindowOwnerPID, onscreen: !!w.kCGWindowIsOnscreen, layer: w.kCGWindowLayer,"
    " w: w.kCGWindowBounds.Width, h: w.kCGWindowBounds.Height})))")
HWND_MESSAGE = -3
KINDS = ("top_visible", "top_hidden", "message_only")


class Window(NamedTuple):
    pid: int
    kind: str  # "top" or "message"
    visible: bool
    class_name: str
    width: int
    height: int


class WinWindows:
    """The `ctypes` calls of Windows."""

    def __init__(self):
        import ctypes
        from ctypes import wintypes

        self.ctypes, self.wintypes = ctypes, wintypes
        self.user = ctypes.WinDLL("user32", use_last_error=True)
        self.user.FindWindowExW.restype = wintypes.HWND
        self.user.FindWindowExW.argtypes = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR]
        self.user.CreateWindowExW.restype = wintypes.HWND

    def _window(self, handle, kind):
        owner, rect = self.wintypes.DWORD(), self.wintypes.RECT()
        name = self.ctypes.create_unicode_buffer(256)
        self.user.GetWindowThreadProcessId(self.wintypes.HWND(handle), self.ctypes.byref(owner))
        self.user.GetClassNameW(self.wintypes.HWND(handle), name, 256)
        self.user.GetWindowRect(self.wintypes.HWND(handle), self.ctypes.byref(rect))
        visible = bool(self.user.IsWindowVisible(self.wintypes.HWND(handle)))
        return Window(owner.value, kind, visible, name.value, rect.right - rect.left, rect.bottom - rect.top)

    def enumerate(self):
        found = []
        callback_type = self.ctypes.WINFUNCTYPE(self.wintypes.BOOL, self.wintypes.HWND, self.wintypes.LPARAM)

        def take(handle, _):
            found.append(self._window(handle, "top"))
            return True
        if not self.user.EnumWindows(callback_type(take), 0):
            raise Blocked("EnumWindows failed")
        handle = self.user.FindWindowExW(HWND_MESSAGE, None, None, None)
        while handle:
            found.append(self._window(handle, "message"))
            handle = self.user.FindWindowExW(HWND_MESSAGE, handle, None, None)
        return found

    @contextmanager
    def helper(self):
        """A hidden top-level window and a message-only window of this process, for the control."""
        made = [self.user.CreateWindowExW(0, "STATIC", None, 0, 0, 0, 0, 0, parent, None, None, None)
                for parent in (None, self.wintypes.HWND(HWND_MESSAGE))]
        try:
            if not all(made):
                raise Blocked("the helper windows could not be made")
            yield os.getpid()
        finally:
            for handle in made:
                if handle:
                    self.user.DestroyWindow(self.wintypes.HWND(handle))


def _mac_windows(run):
    code, out, _ = run(["osascript", "-l", "JavaScript", "-e", MAC_SCRIPT])
    if code != 0:
        raise Blocked(f"the window list failed (rc {code})")
    try:
        return [Window(int(r["pid"]), "top", bool(r["onscreen"]), "", int(r["w"]), int(r["h"])) for r in json.loads(out)]
    except (ValueError, KeyError, TypeError):
        raise Blocked("the window list is not interpretable")


def _windows_windows(api, control_pid):
    with api.helper() as helper_pid:
        found = api.enumerate()
    own = [w for w in found if w.pid == helper_pid]
    hidden = any(w.kind == "top" and not w.visible for w in own)
    if not (hidden and any(w.kind == "message" for w in own) and any(w.pid == control_pid for w in found)):
        raise Blocked("a control window was not found: the census cannot show that there is no window")
    return found


def _kind(window):
    if window.kind == "message":
        return "message_only"
    return "top_visible" if window.visible else "top_hidden"


def census(family, pids, run, control_pid, api=None):
    """{pid: {"top_visible": [...], "top_hidden": [...], "message_only": [...]}} with class name and size."""
    if family == "windows":
        found = _windows_windows(api or WinWindows(), control_pid)
    elif family == "macos":
        found = _mac_windows(run)
        if not any(w.pid == control_pid for w in found):
            raise Blocked("a control window was not found: the census cannot show that there is no window")
    else:
        raise Blocked("no window census for this platform")
    result = {pid: {kind: [] for kind in KINDS} for pid in pids}
    for window in (w for w in found if w.pid in result):
        result[window.pid][_kind(window)].append({"class": window.class_name, "size": [window.width, window.height]})
    return result


class Census:
    """The census of one run, as the observer calls it."""

    def __init__(self, family, run):
        self.family, self.run = family, run

    def __call__(self, pid, control_pid=None):
        return census(self.family, [pid], self.run, control_pid)[pid]

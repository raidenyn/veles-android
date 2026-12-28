"""Before/after comparison of files and app registrations around a macOS run (design D9).

Weaker than watching: a file that is written and removed again during the run is not seen. The result word is
therefore `none_left_in_compared_places`, never `none_observed`.

Own places hold only what the driver, Chrome and the bridge use, so every difference counts there, except names that a
control run without the bridge leaves too. Other programs write into the shared places all the time, so only entries
whose path names the bundle identifier or the program count there; the others are only counted.
"""
import json
import os
import re
import stat
from pathlib import Path
from typing import NamedTuple

from .errors import Blocked, Refused
from .macid import APPROVED_BUNDLE_ID

NONE_LEFT = "none_left_in_compared_places"
FILES = "no_filesystem_write_outside_test_dirs"
REGISTRATIONS = "no_launchservices_registration_change"
LSREGISTER = ("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister")
LIBRARY = ("Preferences", "Caches", "Application Support", "Containers", "HTTPStorages", "Logs", "Saved Application State", "WebKit")
LIMIT = 200_000
CONTROL_NAME = "acceptance-control"
ALWAYS_REGISTERED = "com.apple.finder"  # a dump without it has not listed the registrations
AGE = re.compile(r", \U0001d6e5[^)\n]*(?=\))")  # "how long ago", printed beside a date: another on every dump


class Place(NamedTuple):
    label: str
    path: Path
    own: bool
    depth: int = 0  # 0 = the whole tree


class Snapshot(NamedTuple):
    entries: dict  # (label, relative path) -> (kind, mode, size, mtime_ns, ctime_ns, inode)
    unreadable: list


class Difference(NamedTuple):
    left: list
    places: list
    unreadable: list
    excused: list
    unattributed: int


def normalise(name):
    """A name with its random endings replaced by `*`."""
    parts = (re.sub(r"(?<=[._-])(?=[A-Za-z0-9]*[A-Z0-9])[A-Za-z0-9]{6,}$", "*", part) for part in name.split("/"))
    return "/".join(re.sub(r"\d{3,}", "*", part) for part in parts)


def _signature(info):
    """A folder's size and times follow its content, which is compared entry by entry."""
    kind = stat.S_IFMT(info.st_mode)
    if kind == stat.S_IFDIR:
        return (kind, stat.S_IMODE(info.st_mode))
    return (kind, stat.S_IMODE(info.st_mode), info.st_size, info.st_mtime_ns, info.st_ctime_ns, info.st_ino)


class _Walk:
    def __init__(self, place, excluded, scandir, limit, into):
        self.place, self.excluded, self.scandir, self.limit, self.into = place, excluded, scandir, limit, into
        self.count = 0

    def folder(self, path, relative, depth):
        try:
            with _closing(self.scandir(path)) as listing:
                for entry in listing:
                    self.entry(entry, relative + entry.name, depth)
        except FileNotFoundError:
            pass  # removed while it was read; other programs do that all the time
        except PermissionError:
            self.into.unreadable.append(f"{self.place.label}: {relative or '.'}")

    def entry(self, entry, relative, depth):
        if entry.path in self.excluded:
            return
        self.count += 1
        if self.count > self.limit:
            raise Blocked(f"{self.place.label} holds more than {self.limit} entries; a comparison is not cut short")
        try:
            info = entry.stat(follow_symlinks=False)
        except FileNotFoundError:
            return
        self.into.entries[(self.place.label, relative)] = _signature(info)
        if stat.S_ISDIR(info.st_mode) and depth != 1:
            self.folder(entry.path, relative + "/", depth - 1)


class _closing:
    """`os.scandir` gives a context manager; a fake may give a plain iterator."""

    def __init__(self, listing):
        self.listing = listing

    def __enter__(self):
        return self.listing

    def __exit__(self, *unused):
        getattr(self.listing, "close", lambda: None)()


def snapshot(places, excluded=(), scandir=os.scandir, limit=LIMIT):
    taken = Snapshot({}, [])
    skipped = {str(p) for p in excluded}
    for place in places:
        _Walk(place, skipped, scandir, limit, taken).folder(str(place.path), "", place.depth)
    return taken


def _changes(before, after):
    for key in sorted(set(before.entries) | set(after.entries)):
        if key not in before.entries:
            yield key, "new"
        elif key not in after.entries:
            yield key, "removed"
        elif before.entries[key] != after.entries[key]:
            yield key, "changed"


def compare(before, after, own_labels, names, baseline_names):
    """`names` are the strings that make an entry of a shared place count."""
    left, excused, unattributed = [], [], 0
    for (label, relative), how in _changes(before, after):
        line = f"{label}: {how} {relative}"
        if label not in own_labels:
            if any(n in f"{label}/{relative}" for n in names):
                left.append(line)
            else:
                unattributed += 1
        elif (label, normalise(relative)) in baseline_names:
            excused.append(line)
        else:
            left.append(line)
    places = sorted({label for label, _ in before.entries} | own_labels)
    return Difference(left, places, sorted(set(before.unreadable + after.unreadable)), excused, unattributed)


def registrations(text, names):
    """The records of an `lsregister -dump` that name one of `names`."""
    records = re.split(r"^-{20,}\s*$", text, flags=re.MULTILINE)
    return {AGE.sub("", record).strip() for record in records if any(n in record for n in names)}


def load_baseline(path, commit, platform):
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("commit") != commit or doc.get("platform") != platform:
        raise Refused(f"the control run {path} is of another commit or platform")
    return {(label, name) for label, name in doc["names"]}


class MacWriteMonitor:
    """One run: `start` before Chrome starts, `observe` after the observation."""

    covers = (FILES, REGISTRATIONS)

    def __init__(self, host, work, home, user_tmp, run, baseline_names, scandir=os.scandir, limit=LIMIT):
        host, work, home = Path(host), Path(work), Path(home)
        bundle = host.parents[2]
        self.home, self.run, self.scandir, self.limit = home, run, scandir, limit
        self.baseline_names = set(baseline_names)
        self.names = (APPROVED_BUNDLE_ID, host.name)
        self.registered_names = (APPROVED_BUNDLE_ID, str(host))
        tmp = work / "tmp"
        tmp.mkdir(mode=0o700, exist_ok=True)
        self.env = {"TMPDIR": str(tmp)}
        self.own = [Place("app", bundle.parent, True), Place("tmp", tmp, True)]
        if (work / "relay").is_dir():
            self.own.append(Place("cwd", work / "relay", True))  # the bridge inherits the relay's folder
        self.shared = [Place("user-tmp", Path(user_tmp), False), Place("home", home, False, depth=1)]
        self.shared += [Place(f"Library/{name}", home / "Library" / name, False) for name in LIBRARY]
        self.excluded = [work, work / "chrome-profile", work / "relay" / "logs"]
        self.before = self.registered = None

    def _snapshot(self):
        for place in self.own:
            if not place.path.is_dir():
                raise Blocked(f"the place '{place.label}' does not exist")
        shared = snapshot(self.shared, self.excluded, self.scandir, self.limit)
        own = snapshot(self.own, self.excluded, self.scandir, self.limit)
        return Snapshot({**shared.entries, **own.entries}, shared.unreadable + own.unreadable)

    def _compare(self, before, after):
        return compare(before, after, {p.label for p in self.own}, self.names, self.baseline_names)

    def _registrations(self):
        code, out, _ = self.run([LSREGISTER, "-dump"])
        if code != 0:
            raise Blocked(f"lsregister failed (rc {code})")
        if ALWAYS_REGISTERED not in out:
            raise Blocked(f"lsregister did not list {ALWAYS_REGISTERED}: the dump fails its control")
        return registrations(out, self.registered_names)

    def _check_controls(self):
        """A file made in each own place, and a preference file with the bundle identifier, must be found."""
        made = [(p.label, p.path / CONTROL_NAME) for p in self.own]
        preference = self.home / "Library" / "Preferences" / f"{APPROVED_BUNDLE_ID}.{CONTROL_NAME}"
        made.append(("Library/Preferences", preference))
        first = self._snapshot()
        try:
            for _, path in made:
                path.write_text("control")
            found = self._compare(first, self._snapshot()).left
        finally:
            for _, path in made:
                path.unlink(missing_ok=True)
        missing = [label for label, path in made if f"{label}: new {path.name}" not in found]
        if missing:
            raise Blocked(f"the comparison did not find its control file in: {missing}")

    def start(self):
        self._check_controls()
        self.registered = self._registrations()
        self.before = self._snapshot()

    def difference(self):
        if self.before is None:
            raise Blocked("no snapshot from before the run")
        found = self._compare(self.before, self._snapshot())
        refused = [line for line in found.unreadable if self._matters(line)]
        if refused:
            raise Blocked(f"these places could not be read: {refused[:5]}")
        return found

    def _matters(self, line):
        """macOS refuses other programs' folders. Such a folder of a shared place is only listed, unless it names the bridge."""
        return line.partition(": ")[0] in {p.label for p in self.own} or any(n in line for n in self.names)

    def observe(self):
        """{observation name: (result word, detail for the capture)}"""
        found = self.difference()
        new = self._registrations() - self.registered
        return {FILES: (NONE_LEFT if not found.left else "observed", found._asdict()),
                REGISTRATIONS: (NONE_LEFT if not new else "observed", {"new_or_changed": len(new)})}


def baseline_run(monitor, chrome, out, commit):
    """The control run without the bridge: `chrome(env)` starts Chrome with the extension and closes it."""
    out = Path(out)
    if out.exists():
        raise Refused(f"{out} exists; a control run is never overwritten")
    monitor.start()
    chrome(monitor.env)
    found = monitor.difference()
    own = {p.label for p in monitor.own}
    names, excluded = set(), []
    for line in found.left:
        label, _, rest = line.partition(": ")
        if label in own:
            names.add((label, normalise(rest.partition(" ")[2])))
            excluded.append(line)
    doc = {"commit": commit, "platform": "macos", "names": sorted(names), "excluded": excluded}
    out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    return doc

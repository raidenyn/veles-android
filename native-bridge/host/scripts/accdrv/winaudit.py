"""Writes of the bridge to files and registry, from the Windows audit log (design D8).

Runs in its own elevated process, away from the driver, so that Chrome and the bridge keep normal rights:

    python -I -B winaudit.py serve --exchange DIR --image BRIDGE --allow RUNS_DIR
    python -I -B winaudit.py restore --exchange DIR

The two processes exchange small JSON files in DIR. It changes the audit policy and the global audit rules, saves
the old policy before, refuses to replace a foreign rule and restores and reads back everything it changed.
"""
import sys

sys.dont_write_bytecode = True  # before any sibling is imported: the folder of the copy must stay as it is

import argparse  # noqa: E402
import hashlib  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import re  # noqa: E402
import subprocess  # noqa: E402
import time  # noqa: E402
import xml.etree.ElementTree as ElementTree  # noqa: E402
from datetime import datetime, timezone  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import NamedTuple  # noqa: E402

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from accdrv.errors import Blocked, Refused  # noqa: E402

STATE_FILE = "saved-state.json"
LOG_BYTES = 256 * 1024 * 1024  # the Security log while armed; 20 MB wraps within a second of a busy start
CATEGORIES = ("File System", "Registry", "Handle Manipulation")
NO_RULE = "no global SACL"
DELETE, WRITE_DAC, WRITE_OWNER = 0x10000, 0x40000, 0x80000
WRITE_RIGHTS = {  # File: write data, append, write EA, delete child, write attributes; Key: set value, create subkey, link
    "File": 0x2 | 0x4 | 0x10 | 0x40 | 0x100 | DELETE | WRITE_DAC | WRITE_OWNER,
    "Key": 0x2 | 0x4 | 0x20 | DELETE | WRITE_DAC | WRITE_OWNER}
LOSS_EVENTS = {1101, 1102, 4612}  # dropped by the transport, log cleared, queue memory exhausted
WANTED = {4656, 4657, 4663}
CONTROL_KINDS = ("file_write", "file_rename", "file_delete", "value_set", "key_delete")
# A program that makes a new key by its path leaves no event (seen on 2026-12-27; the owner accepted the gap).
NOT_SEEN = {"Key": ["the creation of an empty registry key"]}
CONTROL_TRIES = 10
CLIENT_WAIT_S = 60.0
EPOCH_AS_FILETIME_MS = 11644473600000


class AuditEvent(NamedTuple):
    record_id: int
    event_id: int
    time_ms: float
    object_type: str
    name: str
    access: int
    process: str


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def parse_event(document):
    """One event as `wevtutil /f:xml` writes it."""
    fields, data = {}, {}
    for node in ElementTree.fromstring(document).iter():
        tag = _local(node.tag)
        if tag == "Data":
            data[node.get("Name")] = node.text or ""
        elif tag == "TimeCreated":
            fields["time"] = node.get("SystemTime")
        elif tag in ("EventID", "EventRecordID"):
            fields[tag] = int(node.text)
    when = datetime.strptime(fields["time"][:23], "%Y-%m-%dT%H:%M:%S.%f").replace(tzinfo=timezone.utc)
    object_type = "Key" if fields["EventID"] == 4657 else data.get("ObjectType", "")
    return AuditEvent(fields["EventRecordID"], fields["EventID"], when.timestamp() * 1000, object_type,
                      data.get("ObjectName", ""), int(data.get("AccessMask") or "0", 16), data.get("ProcessName", ""))


def select(events, image, from_ms, to_ms):
    """The events of the program at `image` inside the window. A process id can be used again; the path cannot."""
    wanted = image.casefold()
    return [e for e in events if e.process.casefold() == wanted and from_ms <= e.time_ms <= to_ms]


def _is_write(event):
    return event.event_id == 4657 or bool(event.access & WRITE_RIGHTS.get(event.object_type, 0))


def _inside(name, folder):
    return name.casefold().startswith(folder.casefold().rstrip("\\") + "\\")


def _entry(event):
    return {"type": event.object_type, "object": event.name, "event": event.event_id, "access": hex(event.access)}


def judge(events, allowed, resolve):
    """`resolve(type, name)` answers 'written', 'not_written' or None for an access that was only requested."""
    answer = {"written": [], "written_allowed": [], "requested_not_written": [], "unresolved": []}
    writes = [e for e in events if _is_write(e)]
    used = [e for e in writes if e.event_id != 4656]
    names = {e.name.casefold() for e in used}
    requested = {e.name.casefold(): e for e in writes if e.event_id == 4656 and e.name.casefold() not in names}
    for event in used + [e for e in requested.values() if _resolved(answer, e, resolve)]:
        allow = event.object_type == "File" and _inside(event.name, allowed)
        answer["written_allowed" if allow else "written"].append(_entry(event))
    return answer


def _resolved(answer, event, resolve):
    """True for a request that turned out to be a write; the others are listed."""
    outcome = resolve(event.object_type, event.name)
    if outcome != "written":
        answer["requested_not_written" if outcome == "not_written" else "unresolved"].append(_entry(event))
    return outcome == "written"


def outcome_of(last_write_ms, window):
    """Whether an object whose last write is known was written inside the window."""
    if last_write_ms > window[1]:
        return None  # written later: it says nothing about the window
    return "written" if last_write_ms >= window[0] else "not_written"


def resolve_object(kind, name, window):
    try:
        last = _key_write_ms(name) if kind == "Key" else os.stat(name).st_mtime * 1000
    except OSError:
        return None
    return outcome_of(last, window)


def _key_write_ms(name):
    import winreg  # Windows only

    parts = name.split("\\", 3)  # ['', 'REGISTRY', 'USER' | 'MACHINE', rest]
    hive = {"USER": winreg.HKEY_USERS, "MACHINE": winreg.HKEY_LOCAL_MACHINE}.get(parts[2].upper())
    if hive is None:
        raise OSError("only keys of a user or of the machine are resolved")
    with winreg.OpenKey(hive, parts[3]) as key:
        return winreg.QueryInfoKey(key)[2] / 10000 - EPOCH_AS_FILETIME_MS


def _run(argv):
    p = subprocess.run(argv, capture_output=True, text=True, errors="replace", timeout=120)
    return p.returncode, p.stdout, p.stderr


def _write_json(path, doc):
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(doc), encoding="utf-8")
    os.replace(temporary, path)


def sha256_of(path):
    try:
        return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    except OSError as e:
        raise Refused(f"the program to watch cannot be read: {path} ({type(e).__name__})")


SESSION_FILES = ("armed.json", "restored.json", "stop", "request-*.json", "answer-*.json")


class Monitor:
    def __init__(self, exchange, image, allow, run=_run, control_image=sys.executable, wall_ms=lambda: time.time() * 1000,
                 resolve=resolve_object, digest=sha256_of):
        self.exchange, self.image, self.allow = Path(exchange), image, allow
        self.run, self.control_image, self.wall_ms, self.resolve = run, control_image, wall_ms, resolve
        self.store, self.last, self.loss, self.controls_start = [], 0, None, {}
        self.digest, self.watched = digest, {}

    # commands -------------------------------------------------------------------------------------------------------
    def _do(self, argv):
        code, out, _ = self.run(argv)
        if code != 0:
            raise Blocked(f"{argv[0]} {argv[1]} failed (rc {code})")
        return out

    def _no_rule(self, kind):
        return NO_RULE in self._do(["auditpol", "/resourceSACL", f"/type:{kind}", "/view"])

    def _backup(self, name):
        path = self.exchange / name
        path.unlink(missing_ok=True)
        self._do(["auditpol", "/backup", f"/file:{path}"])
        return path

    def _events(self, query):
        out = self._do(["wevtutil", "qe", "Security", *query, "/f:xml"])
        return [parse_event(d) for d in re.findall(r"<Event[ >].*?</Event>", out, re.DOTALL)]

    def _edge(self, newest):
        found = self._events(["/c:1", f"/rd:{'true' if newest else 'false'}"])
        if not found:
            raise Blocked("the Security log could not be read")
        return found[0].record_id

    # arm and restore ------------------------------------------------------------------------------------------------
    def arm(self):
        if (self.exchange / STATE_FILE).exists():
            raise Refused(f"a saved audit state of an unfinished run exists; restore it first: winaudit.py restore --exchange {self.exchange}")
        for pattern in SESSION_FILES:  # an old answer or "armed" must not be taken for this session's
            for old in self.exchange.glob(pattern):
                old.unlink()
        self.watched = {"session": os.urandom(8).hex(), "image": self.image, "image_sha256": self.digest(self.image),
                        "allow": str(self.allow)}
        for kind in WRITE_RIGHTS:
            if not self._no_rule(kind):
                raise Blocked(f"a global audit rule for {kind} exists already; nothing foreign is replaced")
        saved = self._backup("policy-before.csv")
        _write_json(self.exchange / STATE_FILE, {"policy": str(saved), "log_bytes": self._log_bytes()})
        try:
            self._switch_on()
        except BaseException:
            self.restore()
            raise

    def _log_bytes(self):
        found = re.search(r"maxSize:\s*(\d+)", self._do(["wevtutil", "gl", "Security"]))
        if not found:
            raise Blocked("the size of the Security log could not be read")
        return int(found.group(1))

    def _set_log_bytes(self, size):
        return ["wevtutil", "sl", "Security", f"/ms:{size}"]

    def _switch_on(self):
        self._do(self._set_log_bytes(max(LOG_BYTES, self._log_bytes())))
        for category in CATEGORIES:
            self._do(["auditpol", "/set", f"/subcategory:{category}", "/success:enable"])
        for kind, mask in WRITE_RIGHTS.items():
            self._do(["auditpol", "/resourceSACL", "/set", f"/type:{kind}", "/user:Everyone", "/success", f"/access:{mask:#x}"])
        self.last = self._edge(newest=True)
        self.controls_start = self._run_controls()
        missing = [kind for kind, seen in self.controls_start.items() if not seen]
        if missing:
            raise Blocked(f"the audit log does not show the control writes: {missing}")
        _write_json(self.exchange / "armed.json",
                    {**self.watched, "controls": self.controls_start, "armed_ms": self.wall_ms()})

    def restore(self):
        state = self.exchange / STATE_FILE
        if not state.exists():
            return
        kept = json.loads(state.read_text(encoding="utf-8"))
        saved, log_bytes = Path(kept["policy"]), kept["log_bytes"]
        problems = []
        for kind in WRITE_RIGHTS:
            self._attempt(problems, ["auditpol", "/resourceSACL", "/clear", f"/type:{kind}"])
        self._attempt(problems, ["auditpol", "/restore", f"/file:{saved}"])
        self._attempt(problems, self._set_log_bytes(log_bytes))
        problems += self._read_back(saved, log_bytes)
        if problems:
            raise Blocked(f"audit settings not restored (the saved state is kept): {problems}")
        state.unlink()
        (self.exchange / "armed.json").unlink(missing_ok=True)
        _write_json(self.exchange / "restored.json", {"restored": True})

    def _attempt(self, problems, argv):
        try:
            self._do(argv)
        except (Blocked, OSError, subprocess.SubprocessError) as e:
            problems.append(str(e))

    def _read_back(self, saved, log_bytes):
        problems = []
        try:
            problems += [f"a global rule for {kind} is left" for kind in WRITE_RIGHTS if not self._no_rule(kind)]
            if self._backup("policy-after.csv").read_bytes() != saved.read_bytes():
                problems.append("the audit policy differs from the saved one")
            if self._log_bytes() != log_bytes:
                problems.append("the size of the Security log differs from the saved one")
        except (Blocked, OSError, subprocess.SubprocessError) as e:
            problems.append(f"read-back failed: {e}")
        return problems

    # observe --------------------------------------------------------------------------------------------------------
    def step(self):
        """Take what is new in the log. It holds 20 MB and wraps during a case, so it is read in steps."""
        newest = self._edge(newest=True)
        if newest > self.last:
            used = " or ".join(f"EventID={n}" for n in sorted(WANTED | LOSS_EVENTS))
            self._keep(self._events([f"/q:*[System[EventRecordID>{self.last} and EventRecordID<={newest} and ({used})]]"]))
        if self._edge(newest=False) > self.last + 1:
            self.loss = self.loss or "events were overwritten before they were read"
        self.last = newest

    def _keep(self, events):
        ours = {self.image.casefold(), self.control_image.casefold()}
        for event in events:
            if event.event_id in LOSS_EVENTS:
                self.loss = self.loss or f"Windows reported lost audit events (event {event.event_id})"
            elif event.event_id in WANTED and event.process.casefold() in ours:
                self.store.append(event)

    def _run_controls(self, sleep=time.sleep):
        marker = "veles-audit-control-" + os.urandom(6).hex()
        folder = self.exchange / "control"
        folder.mkdir(exist_ok=True)
        self._do([self.control_image, "-I", "-B", str(Path(__file__).resolve()), "control", "--dir", str(folder), "--marker", marker])
        for attempt in range(CONTROL_TRIES):
            self.step()
            seen = seen_controls(self.store, self.control_image, marker)
            if all(seen.values()) or attempt == CONTROL_TRIES - 1:
                return seen
            sleep(0.5)

    def answer(self, from_ms, to_ms):
        end = self._run_controls()
        window = (from_ms, to_ms)
        chosen = select(self.store, self.image, from_ms, to_ms)
        result = judge(chosen, self.allow, lambda kind, name: self.resolve(kind, name, window))
        return {**result, **self.watched, "loss": self.loss, "controls": {"start": self.controls_start, "end": end}}

    # serve ----------------------------------------------------------------------------------------------------------
    def serve(self, sleep=time.sleep):
        self.arm()
        try:
            while True:
                self.step()
                self._answer_requests()
                if (self.exchange / "stop").exists():
                    break
                sleep(1.0)
        finally:
            self.restore()

    def _answer_requests(self):
        for request in sorted(self.exchange.glob("request-*.json")):
            answer = request.with_name(request.name.replace("request-", "answer-"))
            if answer.exists():
                continue
            window = json.loads(request.read_text(encoding="utf-8"))
            if self.wall_ms() > window["to_ms"]:  # only after a step that began later than the window's end
                _write_json(answer, self.answer(window["from_ms"], window["to_ms"]))


def _control_checks(marker):
    child = "\\" + marker + "\\child"
    return {
        "file_write": lambda e: e.object_type == "File" and e.name.endswith("\\a.txt") and e.access & 0x6,
        "file_rename": lambda e: e.object_type == "File" and e.name.endswith("\\a.txt") and e.access & DELETE,
        "file_delete": lambda e: e.object_type == "File" and e.name.endswith("\\b.txt") and e.access & DELETE,
        "value_set": lambda e: e.event_id == 4657 and e.name.endswith(child),
        "key_delete": lambda e: e.object_type == "Key" and e.name.endswith(child) and e.access & DELETE}


def seen_controls(events, control_image, marker):
    """Which kinds of the control child's writes the events show, with path and program."""
    mine = [e for e in events if e.process.casefold() == control_image.casefold() and marker in e.name]
    checks = _control_checks(marker)
    return {kind: any(checks[kind](e) for e in mine) for kind in CONTROL_KINDS}


class AuditClient:
    """The driver's side of the exchange folder."""

    def __init__(self, exchange, clock=time.time, sleep=time.sleep):
        self.exchange, self.clock, self.sleep = Path(exchange), clock, sleep

    def _await(self, name, missing):
        deadline = self.clock() + CLIENT_WAIT_S
        while not (self.exchange / name).exists():
            if self.clock() >= deadline:
                raise Blocked(missing)
            self.sleep(0.2)
        return json.loads((self.exchange / name).read_text(encoding="utf-8"))

    def wait_armed(self):
        return self._await("armed.json", "the audit monitor is not armed")

    def observe(self, from_ms, to_ms):
        number = len(list(self.exchange.glob("request-*.json"))) + 1
        _write_json(self.exchange / f"request-{number}.json", {"from_ms": from_ms, "to_ms": to_ms})
        return self._await(f"answer-{number}.json", "no answer from the audit monitor")


class AuditMonitor:
    """The write monitor of one run: from before Chrome starts until the observation."""

    covers = ("no_filesystem_write_outside_test_dirs", "no_registry_write_outside_test_manifest")

    def __init__(self, client, work, host, wall_ms=lambda: time.time() * 1000):
        self.client, self.work, self.host, self.wall_ms = client, str(work), str(host), wall_ms
        self.from_ms = self.armed = None

    def start(self):
        self.armed = self.client.wait_armed()
        self._check_watched()
        self.from_ms = self.wall_ms()
        if self.from_ms < self.armed["armed_ms"]:
            raise Blocked("the audit monitor was not armed yet when the run began")

    def _check_watched(self):
        """The monitor is started by hand: it must watch this run's bridge and excuse only this run's work root."""
        wanted = {"image": self.host, "image_sha256": sha256_of(self.host), "allow": str(Path(self.work).parent)}
        other = [key for key, value in wanted.items() if str(self.armed.get(key, "")).casefold() != value.casefold()]
        if other:
            raise Blocked(f"the audit monitor watches something else than this run: {', '.join(other)} differ")

    def _published(self, entries):
        return [{**e, "object": e["object"].replace(self.work, "<work>")} for e in entries]

    def observe(self):
        if self.from_ms is None:
            raise Blocked("the audit window was not opened")
        answer = self.client.observe(self.from_ms, self.wall_ms())
        controls = answer["controls"]
        if answer.get("session") != self.armed["session"]:
            raise Blocked("the audit answer is of another session of the monitor")
        if answer["loss"] or answer["unresolved"] or not all(controls["start"].values()) or not all(controls["end"].values()):
            raise Blocked(f"the audit answer cannot be judged: loss={answer['loss']!r}, "
                          f"unresolved={len(answer['unresolved'])}, controls={controls}")
        results = {}
        for name, kind in zip(self.covers, ("File", "Key")):
            written = self._published([e for e in answer["written"] if e["type"] == kind])
            detail = {"written": written, "written_allowed": len(answer["written_allowed"]),
                      "requested_not_written": len(answer["requested_not_written"])}
            detail["image"], detail["image_sha256"] = self.armed["image"], self.armed["image_sha256"]
            if kind in NOT_SEEN:
                detail["not_seen"] = NOT_SEEN[kind]
            results[name] = ("observed" if written else "none_observed", detail)
        return results


def control(folder, marker):
    """The known writes: create, write, rename and delete a file; create a key, set a value, delete the key."""
    import winreg  # Windows only

    own = Path(folder) / marker
    own.mkdir()
    (own / "a.txt").write_text("control")
    os.replace(own / "a.txt", own / "b.txt")
    (own / "b.txt").unlink()
    own.rmdir()
    parent = "Software\\" + marker
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, parent) as key:
        with winreg.CreateKey(key, "child") as child:
            winreg.SetValueEx(child, "v", 0, winreg.REG_SZ, "control")
        winreg.DeleteKey(key, "child")
    winreg.DeleteKey(winreg.HKEY_CURRENT_USER, parent)


def _elevated():
    import ctypes  # Windows only

    return bool(ctypes.windll.shell32.IsUserAnAdmin())


def _command(args):
    if args.command == "control":
        control(args.dir, args.marker)
        return 0
    if not _elevated():
        raise Refused("run this from an elevated shell")
    if args.command == "restore":
        Monitor(args.exchange, "", "").restore()
        return 0
    Monitor(args.exchange, args.image, args.allow).serve()
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="command", required=True)
    for name, options in (("serve", ("exchange", "image", "allow")), ("restore", ("exchange",)), ("control", ("dir", "marker"))):
        parser = sub.add_parser(name)
        for option in options:
            parser.add_argument("--" + option, required=True)
    args = ap.parse_args(argv)
    try:
        if os.name != "nt":
            raise Refused("this monitor reads the Windows audit log")
        return _command(args)
    except (Blocked, Refused) as e:
        print(f"winaudit: {e}", file=sys.stderr)
        return 3 if isinstance(e, Refused) else 2


if __name__ == "__main__":
    sys.exit(main())

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from accdrv import winaudit as W
from accdrv.errors import Blocked, Refused

HERE = Path(__file__).resolve().parent
IMAGE = r"C:\work\bin\veles-native-host.exe"
CONTROL = r"C:\Python\python.exe"
ALLOW = r"C:\work\runs"
NO_SACL = "Currently, there is no global SACL for this resource type.\n"


def stamp(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f000Z")


def xml(record, event, ms=5000, **data):
    body = "".join(f"<Data Name='{k}'>{v}</Data>" for k, v in data.items())
    return (f"<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><EventID>{event}</EventID>"
            f"<TimeCreated SystemTime='{stamp(ms)}'/><EventRecordID>{record}</EventRecordID></System>"
            f"<EventData>{body}</EventData></Event>")


def access(record, name, mask, event=4663, image=IMAGE, kind="File", ms=5000):
    return xml(record, event, ms, ObjectType=kind, ObjectName=name, AccessMask=hex(mask), ProcessName=image, ProcessId="0x1f4")


def value_set(record, name, image=IMAGE, ms=5000):
    return xml(record, 4657, ms, ObjectName=name, ObjectValueName="v", ProcessName=image, ProcessId="0x1f4")


def events(*documents):
    return [W.parse_event(d) for d in documents]


class JudgeTests(unittest.TestCase):
    def judged(self, *documents, resolve=lambda kind, name: None):
        chosen = W.select(events(*documents), IMAGE, 1000, 9000)
        return W.judge(chosen, ALLOW, resolve)

    def names(self, answer, key):
        return [e["object"] for e in answer[key]]

    def test_write_rights_of_the_image_are_writes(self):
        answer = self.judged(access(1, r"C:\a", 0x2), access(2, r"C:\b", 0x4), access(3, r"C:\c", 0x10000),
                             access(4, r"C:\read", 0x1), value_set(5, r"\REGISTRY\USER\S-1\Software\x"),
                             access(6, r"C:\other", 0x2, image=r"C:\Windows\notepad.exe"), access(7, r"C:\late", 0x2, ms=9500),
                             access(8, r"C:\d", 0x2, image=IMAGE.upper()))
        self.assertEqual(self.names(answer, "written"), [r"C:\a", r"C:\b", r"C:\c", r"\REGISTRY\USER\S-1\Software\x", r"C:\d"])

    def test_only_the_runs_folder_is_allowed(self):
        answer = self.judged(access(1, ALLOW.upper() + r"\case\file", 0x2), access(2, ALLOW + r"-old\file", 0x2),
                             access(3, r"C:\work\bin\beside", 0x2))
        self.assertEqual(self.names(answer, "written_allowed"), [ALLOW.upper() + r"\case\file"])
        self.assertEqual(self.names(answer, "written"), [ALLOW + r"-old\file", r"C:\work\bin\beside"])

    def test_a_request_is_resolved_by_the_last_write_of_the_object(self):
        outcomes = {r"\REGISTRY\new": "written", r"\REGISTRY\old": "not_written", r"\REGISTRY\gone": None}
        answer = self.judged(*[access(i, name, 0x2, event=4656, kind="Key") for i, name in enumerate(outcomes, 1)],
                             resolve=lambda kind, name: outcomes[name])
        self.assertEqual(self.names(answer, "written"), [r"\REGISTRY\new"])
        self.assertEqual(self.names(answer, "requested_not_written"), [r"\REGISTRY\old"])
        self.assertEqual(self.names(answer, "unresolved"), [r"\REGISTRY\gone"])

    def test_a_request_that_was_also_used_is_a_write(self):
        answer = self.judged(access(1, r"C:\a", 0x2, event=4656), access(2, r"C:\a", 0x2))
        self.assertEqual((self.names(answer, "written"), answer["unresolved"]), ([r"C:\a"], []))


class Machine:
    """auditpol, wevtutil and the control child of a Windows computer, in memory."""

    def __init__(self, exchange):
        self.log_size = 20971520
        self.exchange, self.log, self.record, self.commands = exchange, [], 100, []
        self.sacl, self.enabled, self.fail, self.missing_kind = set(), False, None, None
        self.wrap_after_read, self.lose = False, False

    def add(self, document_of):
        self.record += 1
        self.log.append((self.record, document_of(self.record)))

    def __call__(self, argv):
        self.commands.append(" ".join(argv))
        if self.fail and self.fail in " ".join(argv):
            return 1, "", "failed"
        if argv[0] == "auditpol":
            return self.auditpol(argv)
        if argv[0] == "wevtutil":
            return self.wevtutil(argv)
        return self.control(argv)

    def auditpol(self, argv):
        line = " ".join(argv)
        kind = "File" if "/type:File" in line else "Key"
        if "/resourceSACL" in line:
            return self.sacl_command(line, kind)
        if "/backup" in line:
            Path(line.split("/file:", 1)[1]).write_text("policy enabled\n" if self.enabled else "policy off\n")
        elif "/restore" in line:
            self.enabled = "enabled" in Path(line.split("/file:", 1)[1]).read_text()
        elif "/set" in line:
            self.enabled = True
        return 0, "", ""

    def sacl_command(self, line, kind):
        if "/view" in line:
            return 0, "Entry: 1\n" if kind in self.sacl else NO_SACL, ""
        if "/clear" in line:
            self.sacl.discard(kind)
        else:
            self.sacl.add(kind)
        return 0, "", ""

    def wevtutil(self, argv):
        line = " ".join(argv)
        if argv[1] == "gl":
            return 0, f"name: Security\n  maxSize: {self.log_size}\n", ""
        if argv[1] == "sl":
            self.log_size = int(line.split("/ms:", 1)[1])
            return 0, "", ""
        if "/c:1" in line:
            kept = self.log[-1:] if "/rd:true" in line else self.log[:1]
        else:
            low, high = map(int, re.search(r"EventRecordID>(\d+) and EventRecordID<=(\d+)", line).groups())
            kept = [e for e in self.log if low < e[0] <= high]
            if self.wrap_after_read:  # everything before the previous step is overwritten
                self.log = [e for e in self.log if e[0] > low]
        out = "".join(d for _, d in kept)
        return 0, out, ""

    def control(self, argv):
        marker = argv[argv.index("--marker") + 1]
        folder = argv[argv.index("--dir") + 1]
        made = {"file_write": lambda r: access(r, folder + rf"\{marker}\a.txt", 0x2, image=CONTROL),
                "file_rename": lambda r: access(r, folder + rf"\{marker}\a.txt", 0x10000, image=CONTROL),
                "file_delete": lambda r: access(r, folder + rf"\{marker}\b.txt", 0x10000, image=CONTROL),
                "key_create": lambda r: access(r, rf"\REGISTRY\USER\S-1\Software\{marker}", 0x4, image=CONTROL, kind="Key"),
                "value_set": lambda r: value_set(r, rf"\REGISTRY\USER\S-1\Software\{marker}\child", image=CONTROL),
                "key_delete": lambda r: access(r, rf"\REGISTRY\USER\S-1\Software\{marker}\child", 0x10000, image=CONTROL, kind="Key")}
        for kind, document in made.items():
            if kind != self.missing_kind:
                self.add(document)
        return 0, "", ""


class MonitorTests(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.exchange = Path(td.name)
        self.machine = Machine(self.exchange)
        self.machine.add(lambda r: access(r, r"C:\before", 0x2, image=CONTROL))
        self.now = 0

    def monitor(self):
        return W.Monitor(self.exchange, IMAGE, ALLOW, run=self.machine, control_image=CONTROL,
                         wall_ms=lambda: self.tick(), resolve=lambda kind, name, window: None, digest=lambda path: "d" * 64)

    def tick(self):
        self.now += 1000
        return self.now

    def test_arm_observe_and_restore(self):
        monitor = self.monitor()
        monitor.arm()
        self.assertTrue((self.exchange / "armed.json").exists())
        self.assertEqual(self.machine.sacl, {"File", "Key"})
        self.machine.add(lambda r: access(r, r"C:\escaped", 0x2))
        monitor.step()
        answer = monitor.answer(0, 8000)
        self.assertEqual([e["object"] for e in answer["written"]], [r"C:\escaped"])
        self.assertIsNone(answer["loss"])
        self.assertEqual(set(answer["controls"]["start"].values()), {True})
        self.assertEqual(set(answer["controls"]["end"].values()), {True})
        monitor.restore()
        self.assertEqual((self.machine.sacl, self.machine.enabled), (set(), False))
        self.assertTrue((self.exchange / "restored.json").exists())
        self.assertFalse((self.exchange / W.STATE_FILE).exists())

    def test_a_log_that_wraps_after_each_read_loses_nothing(self):
        monitor = self.monitor()
        monitor.arm()
        self.machine.wrap_after_read = True
        for _ in range(3):
            self.machine.add(lambda r: access(r, r"C:\escaped", 0x2))
            monitor.step()
        answer = monitor.answer(0, 8000)
        self.assertIsNone(answer["loss"])
        self.assertEqual(len(answer["written"]), 3)
        self.assertEqual(set(answer["controls"]["start"].values()), {True})

    def test_events_that_were_overwritten_before_the_read_are_loss(self):
        monitor = self.monitor()
        monitor.arm()
        for _ in range(3):
            self.machine.add(lambda r: access(r, r"C:\x", 0x2))
        self.machine.log = self.machine.log[-1:]
        monitor.step()
        self.assertIn("overwritten", monitor.answer(0, 8000)["loss"])

    def test_dropped_audit_events_are_loss(self):
        for event in (1101, 4612):
            with self.subTest(event=event):
                self.setUp()
                monitor = self.monitor()
                monitor.arm()
                self.machine.add(lambda r: xml(r, event))
                monitor.step()
                self.assertIn(str(event), monitor.answer(0, 8000)["loss"])

    def test_the_creation_of_a_key_is_not_a_control(self):
        """Windows records no event for it: the owner accepted this gap on 2026-12-27."""
        self.machine.missing_kind = "key_create"
        self.monitor().arm()
        self.assertTrue((self.exchange / "armed.json").exists())

    def test_a_step_reads_only_the_events_that_the_monitor_uses(self):
        """The log wraps within seconds: handle closes and the like would fill each read."""
        monitor = self.monitor()
        monitor.arm()
        queries = [c for c in self.machine.commands if "/q:" in c]
        self.assertTrue(queries)
        for query in queries:
            for event in (1101, 1102, 4612, 4656, 4657, 4663):
                self.assertIn(f"EventID={event}", query)

    def test_the_security_log_is_larger_while_armed_and_then_as_before(self):
        """Bursts of the whole computer overwrite a 20 MB log before it is read."""
        for before, armed in ((20971520, W.LOG_BYTES), (W.LOG_BYTES * 2, W.LOG_BYTES * 2)):
            with self.subTest(before=before):
                self.setUp()
                self.machine.log_size = before
                monitor = self.monitor()
                monitor.arm()
                self.assertEqual(self.machine.log_size, armed)
                monitor.restore()
                self.assertEqual(self.machine.log_size, before)

    def test_a_log_size_that_is_not_put_back_keeps_the_saved_state(self):
        monitor = self.monitor()
        monitor.arm()
        self.machine.fail = "sl Security /ms:20971520"
        with self.assertRaisesRegex(Blocked, "not restored"):
            monitor.restore()
        self.assertTrue((self.exchange / W.STATE_FILE).exists())

    def test_arming_says_what_is_watched_and_every_answer_belongs_to_it(self):
        monitor = self.monitor()
        monitor.arm()
        armed = json.loads((self.exchange / "armed.json").read_text())
        self.assertEqual((armed["image"], armed["image_sha256"], armed["allow"]), (IMAGE, "d" * 64, ALLOW))
        self.assertGreater(armed["armed_ms"], 0)
        answer = monitor.answer(0, 8000)
        for key in ("session", "image", "image_sha256", "allow"):
            self.assertEqual(answer[key], armed[key])

    def test_nothing_of_an_earlier_session_is_left_when_it_arms_or_restores(self):
        for name in ("armed.json", "restored.json", "stop", "request-1.json", "answer-1.json"):
            (self.exchange / name).write_text("{}")
        self.machine.fail = "gl Security"
        with self.assertRaises(Blocked):
            self.monitor().arm()
        self.assertEqual([p.name for p in self.exchange.glob("*.json") if not p.name.startswith("policy")], [])
        self.assertFalse((self.exchange / "stop").exists())
        self.machine.fail = None
        monitor = self.monitor()
        monitor.arm()
        monitor.restore()
        self.assertFalse((self.exchange / "armed.json").exists())

    def test_a_missing_control_kind_blocks_and_restores(self):
        self.machine.missing_kind = "value_set"
        with self.assertRaisesRegex(Blocked, "value_set"):
            self.monitor().arm()
        self.assertFalse((self.exchange / "armed.json").exists())
        self.assertEqual((self.machine.sacl, self.machine.enabled), (set(), False))

    def test_an_error_in_the_middle_restores_in_order(self):
        self.machine.fail = "/type:Key /user"
        with self.assertRaises(Blocked):
            self.monitor().arm()
        undo = [c for c in self.machine.commands if "/clear" in c or "/restore" in c]
        self.assertEqual([c.split()[1:3] for c in undo][:2], [["/resourceSACL", "/clear"]] * 2)
        self.assertIn("/restore", undo[-1])
        self.assertFalse((self.exchange / W.STATE_FILE).exists())

    def test_a_foreign_global_rule_is_not_replaced(self):
        self.machine.sacl = {"File"}
        with self.assertRaisesRegex(Blocked, "global audit rule"):
            self.monitor().arm()
        self.assertEqual(self.machine.sacl, {"File"})
        self.assertFalse(any("/set" in c for c in self.machine.commands))

    def test_a_left_over_state_refuses_and_names_the_command(self):
        (self.exchange / W.STATE_FILE).write_text("{}")
        with self.assertRaisesRegex(Refused, "winaudit.py restore"):
            self.monitor().arm()
        self.assertEqual(self.machine.commands, [])

    def test_a_failed_read_back_keeps_the_saved_state(self):
        monitor = self.monitor()
        monitor.arm()
        self.machine.fail = "/clear /type:Key"
        with self.assertRaisesRegex(Blocked, "not restored"):
            monitor.restore()
        self.assertTrue((self.exchange / W.STATE_FILE).exists())
        self.assertFalse((self.exchange / "restored.json").exists())

    def test_serve_answers_requests_until_stopped(self):
        monitor = self.monitor()
        client = W.AuditClient(self.exchange, sleep=lambda s: None, clock=self.tick)
        request = self.exchange / "request-1.json"

        def pause(seconds):
            if not request.exists():  # like the driver, it asks only once the monitor is armed
                client.wait_armed()
                request.write_text(json.dumps({"from_ms": 0, "to_ms": 1}))
            if (self.exchange / "answer-1.json").exists():
                (self.exchange / "stop").write_text("")
        monitor.serve(sleep=pause)
        self.assertIsNone(json.loads((self.exchange / "answer-1.json").read_text())["loss"])
        self.assertTrue((self.exchange / "restored.json").exists())

    def test_the_client_blocks_when_nothing_answers(self):
        clock = iter(range(0, 100000, 50))
        client = W.AuditClient(self.exchange, sleep=lambda s: None, clock=lambda: next(clock))
        with self.assertRaisesRegex(Blocked, "not armed"):
            client.wait_armed()
        with self.assertRaisesRegex(Blocked, "no answer"):
            client.observe(0, 1)
        self.assertTrue((self.exchange / "request-1.json").exists())


class ResolveKeyTests(unittest.TestCase):
    """A request without a write is settled by the key's last write time, in a machine hive as in a user hive."""
    BEFORE_THE_WINDOW_MS = 1_000

    def resolve(self, name):
        written = (W.EPOCH_AS_FILETIME_MS + self.BEFORE_THE_WINDOW_MS) * 10000
        registry = mock.MagicMock(HKEY_USERS="users", HKEY_LOCAL_MACHINE="machine")
        registry.QueryInfoKey.return_value = (0, 0, written)
        with mock.patch.dict(sys.modules, {"winreg": registry}):
            answer = W.resolve_object("Key", name, (5_000, 9_000))
        return answer, [(c.args, c.kwargs) for c in registry.OpenKey.call_args_list]

    def test_an_unchanged_key_of_the_machine_is_not_written(self):
        answer, opened = self.resolve(r"\REGISTRY\MACHINE\SYSTEM\ControlSet001\Control\RadioManagement")
        self.assertEqual((answer, opened), ("not_written", [(("machine", r"SYSTEM\ControlSet001\Control\RadioManagement"), {})]))

    def test_an_unchanged_key_of_a_user_is_not_written(self):
        self.assertEqual(self.resolve(r"\REGISTRY\USER\S-1-5-21-1\Software"),
                         ("not_written", [(("users", r"S-1-5-21-1\Software"), {})]))

    def test_a_key_of_an_unknown_hive_stays_unresolved(self):
        self.assertEqual(self.resolve(r"\REGISTRY\A\{guid}\Root"), (None, []))


class CommandLineTests(unittest.TestCase):
    def test_the_module_refuses_other_systems_and_leaves_no_bytecode(self):
        with tempfile.TemporaryDirectory() as td:
            import shutil
            copy = Path(td) / "accdrv"
            shutil.copytree(HERE / "accdrv", copy, ignore=shutil.ignore_patterns("__pycache__"))
            run = subprocess.run([sys.executable, "-I", str(copy / "winaudit.py"), "restore", "--exchange", td],
                                 capture_output=True, text=True, timeout=120)
            if os.name != "nt":
                self.assertEqual(run.returncode, 3, run.stderr)
            self.assertEqual(list(Path(td).rglob("__pycache__")), [])


class AuditMonitorTests(unittest.TestCase):
    ANSWER = {"written": [], "written_allowed": [], "requested_not_written": [], "unresolved": [], "loss": None,
              "controls": {"start": {"file_write": True}, "end": {"file_write": True}}, "session": "s1"}

    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.work = str(Path(td.name) / "runs" / "x")
        self.host = Path(td.name) / "veles-native-host.exe"
        self.host.write_bytes(b"bridge")
        self.armed = {"image": str(self.host), "image_sha256": hashlib.sha256(b"bridge").hexdigest(),
                      "allow": str(Path(self.work).parent), "armed_ms": 5.0, "session": "s1"}

    def observe(self, armed=None, **changes):
        answer, watched = {**self.ANSWER, **changes}, {**self.armed, **(armed or {})}
        asked = []

        class Client:
            def wait_armed(self):
                asked.append("armed")
                return watched

            def observe(self, from_ms, to_ms):
                asked.append((from_ms, to_ms))
                return answer

        times = iter([10.0, 20.0])
        monitor = W.AuditMonitor(Client(), self.work, self.host, wall_ms=lambda: next(times))
        monitor.start()
        result = monitor.observe()
        self.assertEqual(asked, ["armed", (10.0, 20.0)])
        return result

    def test_a_monitor_that_watches_something_else_blocks(self):
        for armed in ({"image": str(self.host) + ".old"}, {"image_sha256": "0" * 64}, {"allow": str(self.host.parent)},
                      {"armed_ms": 11.0}):
            with self.subTest(armed=armed), self.assertRaises(W.Blocked):
                self.observe(armed=armed)

    def test_an_answer_of_another_session_blocks(self):
        with self.assertRaisesRegex(W.Blocked, "session"):
            self.observe(session="s2")

    def test_the_capture_names_the_watched_program(self):
        detail = self.observe()["no_filesystem_write_outside_test_dirs"][1]
        self.assertEqual(detail["image_sha256"], self.armed["image_sha256"])

    def test_files_and_registry_are_answered_apart_without_the_work_folder(self):
        result = self.observe(written=[{"type": "File", "object": self.work + "\\beside.log"}])
        word, detail = result["no_filesystem_write_outside_test_dirs"]
        self.assertEqual(word, "observed")
        self.assertEqual(detail["written"][0]["object"], "<work>\\beside.log")
        word, detail = result["no_registry_write_outside_test_manifest"]
        self.assertEqual((word, detail["not_seen"]), ("none_observed", ["the creation of an empty registry key"]))
        self.assertNotIn("not_seen", result["no_filesystem_write_outside_test_dirs"][1])

    def test_loss_a_missed_control_or_an_unresolved_request_blocks(self):
        for changes in ({"loss": "events lost"}, {"unresolved": [{"type": "File", "object": "x"}]},
                        {"controls": {"start": {"file_write": False}, "end": {"file_write": True}}}):
            with self.subTest(changes=changes), self.assertRaises(W.Blocked):
                self.observe(**changes)


if __name__ == "__main__":
    unittest.main()

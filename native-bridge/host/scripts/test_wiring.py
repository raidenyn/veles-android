import json
import os
import struct
import tempfile
import unittest
from pathlib import Path

from accdrv import relay, wiring
from accdrv.errors import Blocked, Refused


def framed(obj):
    data = json.dumps(obj).encode()
    return struct.pack("<I", len(data)) + data


class TapTests(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.logs = Path(td.name)
        self.now = 0.0

    def sleep(self, seconds):
        self.now += seconds

    def start(self, number, pid, output, events=("out_eof", {"kind": "exit", "code": 0})):
        folder = self.logs / f"start-{number}"
        folder.mkdir()
        lines = [{"kind": "start", "child_pid": pid}]
        lines += [{"kind": e, "wall_ms": 5} if isinstance(e, str) else e for e in events]
        (folder / "events.jsonl").write_text("".join(json.dumps(line) + "\n" for line in lines))
        (folder / "stdout.bin").write_bytes(output)

    def tap(self, pid=11):
        tap = relay.RelayTap(self.logs, clock=lambda: self.now, sleep=self.sleep)
        tap.bind(pid)
        return tap

    def test_good_log(self):
        self.start(1, 11, framed({"type": "ready"}) + framed({"type": "shutdown_complete"}))
        tap = self.tap()
        self.assertEqual(tap.last_json(), {"last_frame": {"type": "shutdown_complete"}, "frames": 2, "rest_bytes": 0})
        self.assertTrue(tap.stdout_closed()["stdout_eof"])
        self.assertEqual(tap.exit_code(), {"exit_code": 0})

    def test_the_start_of_the_process_at_the_trigger_is_read(self):
        self.start(1, 11, framed({"n": 1}))
        self.start(2, 12, framed({"n": 2}))
        self.assertEqual(self.tap(12).last_json()["last_frame"], {"n": 2})

    def test_no_start_of_that_process_blocks(self):
        self.start(1, 11, framed({"n": 1}))
        with self.assertRaisesRegex(Blocked, "no relay log"):
            self.tap(99).last_json()

    def test_unbound_tap_blocks(self):
        with self.assertRaises(Blocked):
            relay.RelayTap(self.logs).last_json()

    def test_output_that_ends_inside_a_frame_blocks_with_the_rest(self):
        self.start(1, 11, framed({"n": 1}) + b"\x09\x00\x00\x00{")
        with self.assertRaisesRegex(Blocked, "5 bytes"):
            self.tap().last_json()

    def test_missing_end_of_output_or_exit_blocks(self):
        self.start(1, 11, framed({"n": 1}), events=({"kind": "exit", "code": 0},))
        self.start(2, 12, framed({"n": 1}), events=("out_eof",))
        with self.assertRaisesRegex(Blocked, "end of output"):
            self.tap(11).stdout_closed()
        with self.assertRaisesRegex(Blocked, "exit"):
            self.tap(12).exit_code()
        self.assertGreaterEqual(self.now, 10.0, "the tap waits for the end before it gives up")

    def test_signal_end(self):
        self.start(1, 11, framed({}), events=("out_eof", {"kind": "exit", "signal": 9}))
        self.assertEqual(self.tap().exit_code(), {"signal": 9})

    def test_a_record_is_only_recorded_by_its_length(self):
        self.start(1, 11, framed({"type": "message", "record_base64": "QUJDRA=="}))
        frame = self.tap().last_json()["last_frame"]
        self.assertEqual(frame, {"type": "message", "record_length": 8})


class SetupTests(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.path = Path(td.name) / "rig.json"
        self.doc = {"serials": {"A": "SERIALA1", "B": "SERIALB2"}, "run_id": "r1", "expected_cert_sha256": "a" * 64,
                    "private_key": "0f" * 32, "adb": "/opt/adb", "apksigner": "/opt/apksigner"}

    def load(self, doc=None, mode=0o600):
        self.path.write_text(json.dumps(self.doc if doc is None else doc))
        os.chmod(self.path, mode)
        return wiring.RigSetup.load(self.path)

    def test_loads_and_builds(self):
        built = self.load().build("linux", lambda argv: (0, "", ""))
        self.assertEqual(set(built), {"rig", "pipe_tap", "windows_census", "write_monitor", "adapter"})
        self.assertIsNotNone(built["rig"].capacity_probe)
        self.assertIsNotNone(built["rig"].gatt_write_probe)
        self.assertIsNotNone(built["rig"].link_failer)
        self.assertIsNotNone(built["rig"].unrelated_advertiser)

    def test_the_write_monitor_of_a_mac_run_needs_the_control_run_of_this_commit(self):
        folder = self.path.parent
        host = folder / "bin" / "VelesOtpDebug.app" / "Contents" / "MacOS" / "veles-native-host"
        host.parent.mkdir(parents=True)
        (folder / "work").mkdir()
        baseline = folder / "baseline.json"
        baseline.write_text(json.dumps({"commit": "c" * 40, "platform": "macos", "names": []}))
        chrome_case, direct_case = {"kind": "chrome"}, {"kind": "direct"}

        def make(doc, commit="c" * 40, family="macos", case=chrome_case):
            return self.load(doc).build(None, lambda argv: (0, "", ""), commit=commit)["write_monitor"](family, case, folder / "work", host)

        with self.assertRaisesRegex(Blocked, "control run"):
            make(self.doc)
        with_baseline = {**self.doc, "baseline_result": str(baseline)}
        self.assertEqual(make(with_baseline).env, {"TMPDIR": str(folder / "work" / "tmp")})
        with self.assertRaisesRegex(Refused, "another commit"):
            make(with_baseline, commit="d" * 40)
        self.assertIsNone(make(with_baseline, family="linux"))
        self.assertIsNone(make(with_baseline, case=direct_case))

    def test_the_control_run_starts_chrome_with_the_extension_and_no_bridge(self):
        folder = self.path.parent
        host = folder / "bin" / "VelesOtpDebug.app" / "Contents" / "MacOS" / "veles-native-host"
        host.parent.mkdir(parents=True)
        host.write_text("bridge")
        (folder / "home" / "Library" / "Preferences").mkdir(parents=True)
        done = []

        class Session:
            def __init__(s, chrome, run_root, home, env):
                s.env = env

            def start(s):
                done.append("start")
                Path(s.env["TMPDIR"], "org.chromium.AbC123").mkdir()

            def load_extension(s, ext_dir):
                done.append("extension")

            def open_page(s, url):
                done.append(url.rsplit("/", 1)[1])

            def dispose(s):
                done.append("dispose")

        out = folder / "control.json"
        wiring.baseline(host, "/chrome", out, "c" * 40, lambda argv: (0, "com.apple.finder", ""), temp_root=str(folder), home=folder / "home",
                        user_tmp=folder / "none", session_factory=Session)
        self.assertEqual(done, ["start", "extension", "connector.html", "dispose"])
        self.assertEqual(json.loads(out.read_text())["names"], [["tmp", "org.chromium.*"]])
        self.assertEqual([p.name for p in folder.glob("veles-acc*")], [])

    def test_unknown_and_missing_keys_are_refused(self):
        with self.assertRaisesRegex(Refused, "unknown"):
            self.load({**self.doc, "surprise": 1})
        for key in self.doc:
            with self.subTest(key=key), self.assertRaisesRegex(Refused, "missing"):
                self.load({k: v for k, v in self.doc.items() if k != key})

    def test_a_key_that_is_not_hex_is_refused(self):
        with self.assertRaisesRegex(Refused, "private_key"):
            self.load({**self.doc, "private_key": "zz" * 32})

    @unittest.skipIf(os.name == "nt", "POSIX permissions")
    def test_a_file_that_others_can_read_is_refused(self):
        with self.assertRaisesRegex(Refused, "readable"):
            self.load(mode=0o644)


if __name__ == "__main__":
    unittest.main()

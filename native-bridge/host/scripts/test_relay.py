"""The recording relay (acceptance/pipe-relay/relay.rs), with the simulator driver of the bridge as its child."""
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOST = HERE.parent
REPO = HOST.parents[1]
ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"
TARGET = REPO / "build" / "native-bridge" / "host-target"
EXE = ".exe" if os.name == "nt" else ""
BUILT = {}


def missing_tool():
    return next((tool for tool in ("rustc", "cargo") if shutil.which(tool) is None), None)


def setUpModule():
    if missing_tool():
        raise unittest.SkipTest(f"{missing_tool()} is not installed")
    out = Path(tempfile.mkdtemp())
    BUILT["dir"] = out
    BUILT["relay"] = out / f"relay{EXE}"
    subprocess.run(["rustc", "--edition", "2024", "-D", "warnings", "-o", str(BUILT["relay"]),
                    str(HOST / "acceptance" / "pipe-relay" / "relay.rs")], cwd=HOST, check=True)
    subprocess.run(["cargo", "build", "--locked", "--features", "test-driver", "--bin", "host-test-driver"],
                   cwd=HOST, env={**os.environ, "CARGO_TARGET_DIR": str(TARGET)}, check=True, capture_output=True)
    BUILT["driver"] = TARGET / "debug" / f"host-test-driver{EXE}"


def tearDownModule():
    shutil.rmtree(BUILT.get("dir", ""), ignore_errors=True)


def frame(doc):
    body = json.dumps(doc).encode()
    return struct.pack("<I", len(body)) + body


HELLO = frame({"envelope_version": 1, "type": "hello", "request_id": "hello", "api_versions": [1]})


def read_frame(stream):
    size = struct.unpack("<I", stream.read(4))[0]
    return json.loads(stream.read(size))


class UnitTests(unittest.TestCase):
    def test_the_relays_own_tests_pass(self):
        binary = BUILT["dir"] / f"relay-tests{EXE}"
        subprocess.run(["rustc", "--edition", "2024", "-D", "warnings", "--test", "-o", str(binary),
                        str(HOST / "acceptance" / "pipe-relay" / "relay.rs")], cwd=HOST, check=True)
        run = subprocess.run([str(binary)], capture_output=True, text=True, timeout=120)
        self.assertEqual(run.returncode, 0, run.stdout)


class RelayTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        self.logs = self.tmp / "logs"
        self.logs.mkdir()

    def install(self, child):
        """A copy of the relay with its configuration beside it."""
        relay = self.tmp / f"relay{EXE}"
        if not relay.exists():
            shutil.copy2(BUILT["relay"], relay)
        (self.tmp / "relay.conf").write_text(f"{child}\n{self.logs}\n")
        return relay

    def start(self, child=None, **kw):
        relay = self.install(child or BUILT["driver"])
        proc = subprocess.Popen([str(relay), ORIGIN], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, **kw)
        self.addCleanup(self.stop, proc)
        return proc

    def stop(self, proc):
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=30)
        for stream in (proc.stdin, proc.stdout, proc.stderr):
            if stream:
                stream.close()

    def events(self, start=1):
        text = (self.logs / f"start-{start}" / "events.jsonl").read_text()
        return [json.loads(line) for line in text.splitlines()]

    def kinds(self, start=1):
        return [e["kind"] for e in self.events(start)]

    def hello_then_eof(self):
        proc = self.start()
        proc.stdin.write(HELLO)
        proc.stdin.flush()
        reply = read_frame(proc.stdout)
        proc.stdin.close()
        rest = proc.stdout.read()
        return proc.wait(timeout=30), reply, rest

    def test_bytes_pass_unchanged_and_the_events_are_in_order(self):
        code, reply, rest = self.hello_then_eof()
        self.assertEqual((code, reply["type"], rest), (0, "ready", b""))
        direct = subprocess.run([str(BUILT["driver"]), ORIGIN], input=HELLO, capture_output=True, timeout=30)
        self.assertEqual((self.logs / "start-1" / "stdout.bin").read_bytes(), direct.stdout)
        self.assertEqual(self.kinds(), ["start", "out", "in_eof", "out_eof", "exit"])
        events = self.events()
        self.assertIsInstance(events[0]["child_pid"], int)
        self.assertEqual(events[1]["total"], len(direct.stdout))
        self.assertEqual(events[-1]["code"], 0)
        self.assertTrue(all("wall_ms" in e and "mono_us" in e for e in events))

    def test_a_cut_frame_ends_with_the_bridge_exit_code(self):
        proc = self.start()
        out, _ = proc.communicate(HELLO[:-3], timeout=30)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(self.events()[-1]["code"], 2)

    def test_a_large_exchange_is_unchanged(self):
        echo = self.tmp / "echo.py"
        echo.write_text(f"#!{sys.executable}\nimport shutil, sys\nshutil.copyfileobj(sys.stdin.buffer, sys.stdout.buffer)\n")
        echo.chmod(0o755)
        data = os.urandom(1 << 20)
        out, _ = self.start(echo).communicate(data, timeout=60)
        self.assertEqual(out, data)
        self.assertEqual((self.logs / "start-1" / "stdout.bin").read_bytes(), data)

    def test_a_reader_that_goes_away_is_logged_and_the_bridge_is_still_read(self):
        proc = self.start()
        proc.stdout.close()
        proc.stdin.write(HELLO)
        proc.stdin.close()
        proc.wait(timeout=30)
        self.assertIn("chrome_gone", self.kinds())
        self.assertEqual(self.kinds()[-2:], ["out_eof", "exit"])

    def test_a_missing_bridge_ends_with_70_and_starts_nothing(self):
        proc = self.start(self.tmp / "nothing")
        proc.communicate(b"", timeout=30)
        self.assertEqual(proc.returncode, 70)
        self.assertNotIn("start", [e["kind"] for e in self.events()])

    def test_two_starts_get_two_folders_and_the_first_is_unchanged(self):
        self.hello_then_eof()
        first = (self.logs / "start-1" / "events.jsonl").read_bytes()
        self.hello_then_eof()
        self.assertEqual(sorted(p.name for p in self.logs.iterdir()), ["start-1", "start-2"])
        self.assertEqual((self.logs / "start-1" / "events.jsonl").read_bytes(), first)

    @unittest.skipUnless(sys.platform.startswith("linux"), "reads /proc")
    def test_killing_the_relay_ends_the_child(self):
        proc = self.start()
        proc.stdin.write(HELLO)
        proc.stdin.flush()
        read_frame(proc.stdout)
        child = self.events()[0]["child_pid"]
        watch = os.pidfd_open(child)
        self.addCleanup(os.close, watch)
        proc.kill()
        proc.wait(timeout=30)
        import select
        self.assertTrue(select.select([watch], [], [], 30)[0], "the child did not end")


if __name__ == "__main__":
    unittest.main()

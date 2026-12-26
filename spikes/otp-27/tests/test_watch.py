import queue
import sys
import tempfile
import unittest
from pathlib import Path

from otp27.watch import Watch, WatchError

# A stand-in for the Node client: it answers by the request's name.
STAND_IN = """
import json, sys
for line in sys.stdin:
    request = json.loads(line)
    if request["do"] == "exit":
        sys.exit(3)
    reply = {"ok": True, "argv": sys.argv[1], "link": [{"event": "sent", "bytes": 3}]}
    if request["do"] == "fail":
        reply = {"ok": False, "error": "boom", "link": [{"event": "error"}]}
    print(json.dumps(reply), flush=True)
"""


class Silent:
    def get(self, timeout):
        raise queue.Empty

    def put(self, item):
        pass


class WatchTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.script = Path(temp.name) / "stand_in.py"
        self.script.write_text(STAND_IN)

    def watch(self, **settings):
        return Watch([sys.executable, str(self.script)], ["docker", "exec"], **settings)

    def test_a_reply_is_returned_without_the_link_events(self):
        with self.watch() as watch:
            reply = watch.ask("hello")
        self.assertEqual(reply, {"ok": True, "argv": '["docker", "exec"]'})
        self.assertEqual(watch.link_events(), '{"event": "sent", "bytes": 3}\n')

    def test_an_error_reply_raises_and_keeps_its_events(self):
        with self.watch() as watch, self.assertRaises(WatchError) as raised:
            watch.ask("fail", code="482913")
        self.assertIn("boom", str(raised.exception))
        self.assertNotIn("482913", str(raised.exception))
        self.assertNotIn("482913", watch.link_events())
        self.assertIn('"error"', watch.link_events())

    def test_a_process_that_ends_early_raises(self):
        with self.watch() as watch, self.assertRaises(WatchError):
            watch.ask("exit")

    def test_a_silent_process_raises_at_the_limit(self):
        with self.watch(replies=Silent()) as watch, self.assertRaises(WatchError) as raised:
            watch.ask("hello", code="482913")
        self.assertNotIn("482913", str(raised.exception))

    def test_the_process_is_ended_on_exit(self):
        with self.watch() as watch:
            watch.ask("hello")
        self.assertIsNotNone(watch.process.poll())

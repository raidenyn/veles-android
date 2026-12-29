"""Tests of the pairing benchmark judge. The times are given; nothing is measured."""
from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pairing_benchmark as bench  # noqa: E402


def record(times):
    return {
        "schema": 1,
        "device": "NE2215",
        "system": "Android 15",
        "versions": {"app": "1.0"},
        "commit": "abc1234",
        "warmup": 10,
        "endpoint": "phone",
        "times_ms": times,
    }


class JudgeTest(unittest.TestCase):
    def test_a_good_record_passes(self):
        self.assertEqual(bench.judge(record([40.0] * 100)), [])

    def test_one_slow_pairing_fails(self):
        self.assertEqual(
            bench.judge(record([40.0] * 99 + [1000.0])), ["one pairing took 1000.0 ms; the limit is below 1000 ms"]
        )

    def test_too_few_pairings_fail(self):
        self.assertEqual(bench.judge(record([40.0] * 99)), ["needs exactly 100 times, has 99"])

    def test_bad_times_fail(self):
        for bad in (float("nan"), float("inf"), 0, -1.0, True, "40"):
            self.assertIn("times must be positive numbers", bench.judge(record([40.0] * 99 + [bad])), bad)
        self.assertIn("times must be positive numbers", bench.judge(record(None)))

    def test_the_record_names_what_was_measured(self):
        for name in ("device", "system", "commit"):
            self.assertIn("missing %s" % name, bench.judge({**record([40.0] * 100), name: ""}))
        self.assertIn("missing versions", bench.judge({**record([40.0] * 100), "versions": {}}))
        self.assertIn("needs a warm-up of 10", bench.judge({**record([40.0] * 100), "warmup": 0}))
        self.assertIn("endpoint must be phone or browser", bench.judge({**record([40.0] * 100), "endpoint": "x"}))
        self.assertIn("needs schema 1", bench.judge({**record([40.0] * 100), "schema": 2}))


class CommandTest(unittest.TestCase):
    def run_main(self, content):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "record.json")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(content)
            with contextlib.redirect_stdout(io.StringIO()) as output:
                status = bench.main([path])
        return status, output.getvalue()

    def test_prints_the_verdict(self):
        status, output = self.run_main(json.dumps(record([40.0] * 99 + [60.0])))
        self.assertEqual((status, output), (0, "NE2215: PASS, slowest 60.0 ms, median 40.0 ms\n"))

    def test_prints_the_problems(self):
        for content in ("{", "[]", json.dumps(record([40.0] * 99))):
            status, output = self.run_main(content)
            self.assertEqual(status, 1, content)
            self.assertTrue(output.startswith("error "), output)

    def test_reads_the_records_of_both_programs(self):
        phone = {"schema": 1, "device": "OnePlus ONEPLUS A6013", "system": "Android 15 (SDK 35)",
                 "versions": {"app": "1.0", "appBuildType": "debug"}, "commit": "abc1234", "warmup": 10,
                 "endpoint": "phone", "times_ms": [40.5] * 100}
        browser = {**phone, "device": "Linux x86 with 16 threads", "system": "Linux",
                   "versions": {"chrome": "159.0.8154.112"}, "endpoint": "browser"}
        self.assertEqual((bench.judge(phone), bench.judge(browser)), ([], []))


if __name__ == "__main__":
    unittest.main()

import unittest

from otp26.lines import parse
from otp26.timing import builds, estimate, recommend, summarise
from tests import logs


def summary(**changes):
    values = {"high_ms": 1000.0, "peak_heap": 4096, "stack_peak": 9000, "spake2": True,
              "booted": True, "ble": True, "plain": 0, "qemu": 0, **changes}
    return {
        "builds": {"plain": values["plain"], "qemu": values["qemu"]},
        "ble": {"verdict": {"passed": values["ble"]}},
        "qemu": {
            "verdict": {"passed": values["spake2"]},
            "booted": values["booted"],
            "operations": {"login": {"estimate": {"high_ms": values["high_ms"]}}},
            "memory": {"peak_heap": values["peak_heap"], "stack_peak": values["stack_peak"]},
        },
    }


class EstimateTest(unittest.TestCase):
    def test_estimate_uses_the_stated_model(self):
        e = estimate(240_000_000)
        self.assertEqual((e.low_ms, e.mid_ms, e.high_ms), (750.0, 1500.0, 2250.0))

    def test_summarise_reports_each_operation_and_the_memory(self):
        events = parse("\n".join([*logs.timings(5, ns=240_000), logs.memory()]) + "\n")
        result = summarise(events)
        login = result["operations"]["login"]
        self.assertEqual((login["samples"], login["median"], login["min"], login["max"]), (5, 240_000, 240_000, 240_000))
        self.assertEqual(login["estimate"]["mid_ms"], 1.5)
        self.assertEqual(result["memory"]["peak_heap"], 4096)

    def test_builds_maps_variant_to_exit_code(self):
        text = logs.line("build", variant="plain", exit=0) + "\n" + logs.line("build", variant="qemu", exit=101) + "\n"
        self.assertEqual(builds(text), {"plain": 0, "qemu": 101})


class RecommendTest(unittest.TestCase):
    def test_all_good_is_go(self):
        self.assertEqual(recommend(summary()), ("GO", []))

    def test_boundaries(self):
        for change, failed in (
            ({"high_ms": 2000.0}, []), ({"high_ms": 2000.1}, ["4"]),
            ({"peak_heap": 32768}, []), ({"peak_heap": 32769}, ["5"]),
            ({"stack_peak": 16384}, []), ({"stack_peak": 16385}, ["5"]),
            ({"spake2": False}, ["1"]), ({"plain": 101}, ["2"]), ({"qemu": 101}, ["2"]),
            ({"booted": False}, ["2"]), ({"ble": False}, ["3"]),
        ):
            with self.subTest(change=change):
                self.assertEqual(recommend(summary(**change))[1], failed)

    def test_missing_data_is_no_go(self):
        self.assertEqual(recommend({}), ("NO-GO", ["1", "2", "3", "4", "5"]))

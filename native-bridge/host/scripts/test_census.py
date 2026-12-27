import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from accdrv import census as C  # noqa: E402
from accdrv.errors import Blocked  # noqa: E402

BRIDGE, CHROME, HELPER = 100, 200, 300


def window(pid, kind="top", visible=False, name="Chrome_WidgetWin_1", width=800, height=600):
    return C.Window(pid, kind, visible, name, width, height)


CONTROLS = [window(CHROME, visible=True), window(HELPER, name="h"), window(HELPER, kind="message", name="h")]


class FakeWindows:
    helper_pid = HELPER

    def __init__(self, found):
        self.found, self.open = found, False

    def helper(self):
        fake = self

        class Helper:
            def __enter__(self):
                fake.open = True
                return fake.helper_pid

            def __exit__(self, *unused):
                fake.open = False
        return Helper()

    def enumerate(self):
        return list(self.found)


class WindowsCensus(unittest.TestCase):
    def census(self, found, pids=(BRIDGE,)):
        return C.census("windows", list(pids), None, control_pid=CHROME, api=FakeWindows(found))

    def test_windows_of_each_process_are_listed_by_kind_without_titles(self):
        found = CONTROLS + [window(BRIDGE, visible=True, name="V"), window(BRIDGE, name="H"), window(BRIDGE, "message", name="M"),
                            window(999, visible=True)]
        result = self.census(found)
        self.assertEqual(list(result), [BRIDGE])
        self.assertEqual(result[BRIDGE]["top_visible"], [{"class": "V", "size": [800, 600]}])
        self.assertEqual(result[BRIDGE]["top_hidden"], [{"class": "H", "size": [800, 600]}])
        self.assertEqual(result[BRIDGE]["message_only"], [{"class": "M", "size": [800, 600]}])
        self.assertNotIn("title", json.dumps(result))

    def test_each_control_window_has_to_be_found(self):
        for missing in range(len(CONTROLS)):
            with self.subTest(missing=missing), self.assertRaisesRegex(Blocked, "control window"):
                self.census(CONTROLS[:missing] + CONTROLS[missing + 1:])

    def test_the_helper_window_exists_only_during_the_call(self):
        api = FakeWindows(CONTROLS)
        C.census("windows", [BRIDGE], None, control_pid=CHROME, api=api)
        self.assertFalse(api.open)


class MacCensus(unittest.TestCase):
    def run_of(self, rows, rc=0):
        def run(argv):
            self.assertEqual(argv[:3], ["osascript", "-l", "JavaScript"])
            return rc, json.dumps(rows), ""
        return run

    def row(self, pid, onscreen=True):
        return {"pid": pid, "onscreen": onscreen, "layer": 0, "w": 10, "h": 20}

    def test_onscreen_windows_are_visible_and_others_hidden(self):
        result = C.census("macos", [BRIDGE], self.run_of([self.row(CHROME), self.row(BRIDGE), self.row(BRIDGE, False)]), control_pid=CHROME)
        self.assertEqual(len(result[BRIDGE]["top_visible"]), 1)
        self.assertEqual(len(result[BRIDGE]["top_hidden"]), 1)
        self.assertEqual(result[BRIDGE]["message_only"], [])

    def test_a_failed_query_or_a_missing_control_blocks(self):
        for run in (self.run_of([], rc=1), self.run_of([self.row(BRIDGE)]), lambda argv: (0, "not json", "")):
            with self.assertRaises(Blocked):
                C.census("macos", [BRIDGE], run, control_pid=CHROME)

    def test_the_bound_census_of_a_run_answers_for_one_process(self):
        run = self.run_of([self.row(CHROME), self.row(BRIDGE)])
        self.assertEqual(len(C.Census("macos", run)(BRIDGE, CHROME)["top_visible"]), 1)


if __name__ == "__main__":
    unittest.main()

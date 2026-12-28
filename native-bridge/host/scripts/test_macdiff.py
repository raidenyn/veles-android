import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from accdrv import macdiff as M  # noqa: E402
from accdrv.errors import Blocked, Refused  # noqa: E402

BUNDLE = "me.nagaev.veles.debug"
RECORD = "bundle id: {bundle}\npath: {path}\nversion: {version}\n"
LINE = "-" * 80


class Machine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home, self.work, self.user_tmp = self.root / "home", self.root / "work", self.root / "usertmp"
        self.host = self.root / "bin" / "VelesOtpDebug.app" / "Contents" / "MacOS" / "veles-native-host"
        for folder in (self.host.parent, self.home / "Library" / "Preferences", self.home / "Library" / "Caches", self.work, self.user_tmp):
            folder.mkdir(parents=True)
        self.host.write_text("bridge")
        self.records = [RECORD.format(bundle=BUNDLE, path=self.host.parents[2], version=1),
                        RECORD.format(bundle="com.example.other", path="/Applications/Other.app", version=1),
                        RECORD.format(bundle="com.apple.finder", path="/System/Library/CoreServices/Finder.app", version=1)]

    def lsregister(self, argv):
        return 0, ("\n" + LINE + "\n").join(self.records), ""

    def monitor(self, **options):
        options.setdefault("baseline_names", set())
        return M.MacWriteMonitor(self.host, self.work, self.home, self.user_tmp, self.lsregister, **options)

    def observed(self, change, monitor=None):
        monitor = monitor or self.monitor()
        monitor.start()
        change()
        return monitor.observe()

    def files(self, change, monitor=None):
        return self.observed(change, monitor)["no_filesystem_write_outside_test_dirs"]

    def registrations(self, change):
        return self.observed(change)["no_launchservices_registration_change"]


class OwnPlaces(Machine):
    def test_nothing_changed_gives_only_the_weaker_word(self):
        word, detail = self.files(lambda: None)
        self.assertEqual(word, "none_left_in_compared_places")
        self.assertEqual(detail["left"], [])
        self.assertIn("app", detail["places"])
        self.assertIn("tmp", detail["places"])

    def test_the_run_gets_its_own_temporary_folder(self):
        monitor = self.monitor()
        self.assertEqual(monitor.env, {"TMPDIR": str(self.work / "tmp")})
        self.assertTrue((self.work / "tmp").is_dir())

    def test_new_changed_removed_link_and_mode_are_left(self):
        beside = self.host.parents[3]
        (beside / "old").write_text("a")
        (beside / "gone").write_text("a")
        (beside / "mode").write_text("a")

        def change():
            (beside / "new").write_text("x")
            (beside / "old").write_text("changed")
            (beside / "gone").unlink()
            os.symlink(self.home, beside / "link")
            (beside / "mode").chmod(0o700)

        word, detail = self.files(change)
        self.assertEqual(word, "observed")
        self.assertEqual(sorted(detail["left"]), ["app: changed mode", "app: changed old", "app: new link", "app: new new", "app: removed gone"])

    def test_the_disposable_profile_does_not_count(self):
        def change():
            (self.work / "chrome-profile").mkdir()
            (self.work / "chrome-profile" / "Cookies").write_text("x")

        self.assertEqual(self.files(change)[0], "none_left_in_compared_places")

    def test_a_name_that_the_control_run_left_is_excused_and_listed(self):
        def change():
            (self.work / "tmp" / "org.chromium.XyZ789").mkdir()
            (self.work / "tmp" / "veles.log").write_text("x")

        names = {("tmp", M.normalise("org.chromium.AbC123"))}
        word, detail = self.files(change, self.monitor(baseline_names=names))
        self.assertEqual(detail["excused"], ["tmp: new org.chromium.XyZ789"])
        self.assertEqual(detail["left"], ["tmp: new veles.log"])
        self.assertEqual(word, "observed")

    def test_an_ordinary_word_is_not_taken_for_a_random_ending(self):
        self.assertEqual(M.normalise("org.chromium"), "org.chromium")
        self.assertEqual(M.normalise("org.chromium.AbC123/socket"), "org.chromium.*/socket")

    def test_the_relay_folder_counts_but_its_logs_do_not(self):
        (self.work / "relay" / "logs").mkdir(parents=True)
        monitor = self.monitor()

        def change():
            (self.work / "relay" / "logs" / "stdout").write_text("x")
            (self.work / "relay" / "dump").write_text("x")

        word, detail = self.files(change, monitor)
        self.assertEqual(detail["left"], ["cwd: new dump"])


class SharedPlaces(Machine):
    def test_a_foreign_entry_is_only_counted(self):
        def change():
            (self.home / "Library" / "Caches" / "com.example.other").write_text("x")
            (self.home / "notes.txt").write_text("x")

        word, detail = self.files(change)
        self.assertEqual((word, detail["left"]), ("none_left_in_compared_places", []))
        self.assertEqual(detail["unattributed"], 2)
        self.assertNotIn("com.example.other", json.dumps(detail))

    def test_an_entry_that_names_the_bundle_or_the_program_counts(self):
        def change():
            (self.home / "Library" / "Caches" / BUNDLE).mkdir()
            (self.user_tmp / "veles-native-host.crash").write_text("x")

        word, detail = self.files(change)
        self.assertEqual(word, "observed")
        self.assertEqual(sorted(detail["left"]), [f"Library/Caches: new {BUNDLE}", "user-tmp: new veles-native-host.crash"])

    def test_only_the_top_level_of_the_home_folder_is_compared(self):
        (self.home / "Documents").mkdir()
        word, detail = self.files(lambda: (self.home / "Documents" / BUNDLE).write_text("x"))
        self.assertEqual(detail["left"], [])


class Refusals(Machine):
    def closed(self, folder):
        folder.mkdir(parents=True)
        real = os.scandir

        def scandir(path):
            if str(path) == str(folder):
                raise PermissionError(path)
            return real(path)

        return scandir

    def test_a_folder_that_the_system_protects_is_listed_and_not_compared(self):
        scandir = self.closed(self.home / "Library" / "Caches" / "closed")
        word, detail = self.files(lambda: None, self.monitor(scandir=scandir))
        self.assertEqual((word, detail["unreadable"]), ("none_left_in_compared_places", ["Library/Caches: closed/"]))

    def test_an_unreadable_folder_that_names_the_bridge_blocks(self):
        for name in (BUNDLE, "veles-native-host"):
            with self.subTest(name=name):
                scandir = self.closed(self.home / "Library" / "Caches" / name)
                with self.assertRaisesRegex(Blocked, "could not be read"):
                    self.files(lambda: None, self.monitor(scandir=scandir))

    def test_an_unreadable_folder_in_an_own_place_blocks(self):
        scandir = self.closed(self.work / "tmp" / "closed")
        with self.assertRaisesRegex(Blocked, "could not be read"):
            self.files(lambda: None, self.monitor(scandir=scandir))

    def test_too_many_entries_block_and_are_not_cut(self):
        for number in range(4):
            (self.home / "Library" / "Caches" / str(number)).write_text("x")
        with self.assertRaisesRegex(Blocked, "more than 3 entries"):
            self.files(lambda: None, self.monitor(limit=3))

    def test_a_control_file_that_is_not_found_blocks(self):
        real = os.scandir

        def scandir(path):
            return iter(()) if str(path) == str(self.work / "tmp") else real(path)

        monitor = self.monitor(scandir=scandir)
        with self.assertRaisesRegex(Blocked, "control"):
            monitor.start()

    def test_the_controls_are_removed(self):
        self.monitor().start()
        self.assertEqual(list((self.work / "tmp").iterdir()), [])
        self.assertEqual(list((self.home / "Library" / "Preferences").iterdir()), [])

    def test_a_dump_without_the_records_of_the_system_blocks(self):
        for answer in ("", "nothing of use"):
            monitor = self.monitor()
            monitor.run = lambda argv: (0, answer, "")
            with self.subTest(answer=answer), self.assertRaisesRegex(Blocked, "control"):
                monitor.start()

    def test_a_failed_registration_dump_blocks(self):
        monitor = self.monitor()
        monitor.run = lambda argv: (1, "", "no")
        with self.assertRaisesRegex(Blocked, "lsregister"):
            monitor.start()


class Registrations(Machine):
    def test_a_registration_from_before_does_not_count(self):
        self.assertEqual(self.registrations(lambda: None)[0], "none_left_in_compared_places")

    def test_the_age_that_the_dump_prints_beside_a_date_is_not_a_change(self):
        record = "bundle id:  X (0x1)\nreg date:  2026-11-16 12:34 (POSIX 1794807272, {})\npath: " + macdiff.APPROVED_BUNDLE_ID
        ages = [macdiff.registrations(record.format(age), [macdiff.APPROVED_BUNDLE_ID])
                for age in ("\U0001d6e5 5wks 3days 22hrs 40min 59secs", "\U0001d6e5 5wks 3days 22hrs 41min 9secs")]
        self.assertEqual(ages[0], ages[1])
        moved = macdiff.registrations(record.replace("1794807272", "1794807999").format("\U0001d6e5 1secs"), [macdiff.APPROVED_BUNDLE_ID])
        self.assertNotEqual(ages[0], moved)

    def test_a_changed_and_another_registration_count(self):
        def change():
            self.records[0] = RECORD.format(bundle=BUNDLE, path=self.host.parents[2], version=2)
            self.records.append(RECORD.format(bundle=BUNDLE, path="/tmp/copy.app", version=1))

        word, detail = self.registrations(change)
        self.assertEqual(word, "observed")
        self.assertEqual(detail["new_or_changed"], 2)

    def test_a_foreign_registration_does_not_count(self):
        def change():
            self.records[1] = RECORD.format(bundle="com.example.other", path="/x", version=2)

        self.assertEqual(self.registrations(change)[0], "none_left_in_compared_places")


class Baseline(Machine):
    def saved(self, **changes):
        doc = {"commit": "c" * 40, "platform": "macos", "names": [["tmp", "org.chromium.*"]], **changes}
        path = self.root / "baseline.json"
        path.write_text(json.dumps(doc))
        return path

    def test_the_result_of_this_commit_and_platform_is_read(self):
        self.assertEqual(M.load_baseline(self.saved(), "c" * 40, "macos"), {("tmp", "org.chromium.*")})

    def test_another_commit_or_platform_is_refused(self):
        for changes in ({"commit": "d" * 40}, {"platform": "windows"}):
            with self.assertRaises(Refused, msg=changes):
                M.load_baseline(self.saved(**changes), "c" * 40, "macos")

    def test_the_control_run_records_the_names_of_the_own_places(self):
        def chrome(env):
            Path(env["TMPDIR"], "org.chromium.AbC123").mkdir()

        out = self.root / "result.json"
        M.baseline_run(self.monitor(), chrome, out, "c" * 40)
        self.assertEqual(M.load_baseline(out, "c" * 40, "macos"), {("tmp", "org.chromium.*")})
        self.assertIn("tmp: new org.chromium.AbC123", json.loads(out.read_text())["excluded"])

    def test_the_control_run_never_overwrites(self):
        out = self.saved()
        with self.assertRaises(Refused):
            M.baseline_run(self.monitor(), lambda env: None, out, "c" * 40)


if __name__ == "__main__":
    unittest.main()

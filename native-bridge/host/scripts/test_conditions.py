import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from accdrv import conditions as C  # noqa: E402
from accdrv.errors import Blocked  # noqa: E402

HINT = "winrt:0123456789ab:1"


class Clock:
    def __init__(self):
        self.now = 1_700_000_000.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class Base(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.scratch = Path(td.name)
        self.clock, self.commands = Clock(), []
        self.power, self.stuck, self.result_missing = "on", False, False

    def make(self, family, **options):
        options.setdefault("radio_app", self.scratch / "VelesOtpDebug.app")
        options.setdefault("verify_app", lambda app: None)
        return C.Conditions(family, self.run_command, clock=self.clock, sleep=self.clock.sleep, scratch=self.scratch, **options)

    def switch(self, action):
        if action != "read" and not self.stuck:
            self.power = action

    def run_command(self, argv):
        self.commands.append(argv)
        if argv[0] == "open":
            self.assertEqual(argv[:4], ["open", "-n", "-W", str(self.scratch / "VelesOtpDebug.app")])
            action, result = argv[5], Path(argv[6])
            self.switch(action)
            if not self.result_missing:
                result.write_text(self.power + "\n")
            return 0, "", ""
        action = argv[argv.index("-Action") + 1]
        self.switch(action)
        return 0, json.dumps({"state": self.power.title()}), ""


class Radio(Base):
    def test_apply_read_restore_and_read_back(self):
        for family, name in (("windows", "RadioState"), ("macos", "IOBluetoothPreferenceGetControllerPowerState")):
            with self.subTest(family=family):
                radio = self.make(family)
                radio.apply("radio_off")
                self.assertEqual(self.power, "off")
                code = radio.native_code("radio_off")
                self.assertEqual((code["value"], code["name"]), ("off", name))
                self.assertTrue(code["source"] and code["read_at"].endswith("Z"))
                radio.restore("radio_off")
                self.assertTrue(radio.verify_restored("radio_off"))
                self.assertEqual(self.power, "on")

    def test_an_apply_without_effect_is_restored_and_blocked(self):
        self.stuck = True
        with self.assertRaisesRegex(Blocked, "did not take effect"):
            self.make("windows").apply("radio_off")
        self.assertIn("on", [argv[argv.index("-Action") + 1] for argv in self.commands])

    def test_the_mac_program_that_writes_no_result_blocks_after_fifteen_seconds(self):
        self.result_missing = True
        before = self.clock.now
        with self.assertRaisesRegex(Blocked, "no result"):
            self.make("macos").apply("radio_off")
        self.assertGreaterEqual(self.clock.now - before, 15)

    def test_the_mac_program_runs_only_inside_the_approved_app(self):
        def refuse(app):
            raise Blocked("not the approved identity")

        for options in ({"radio_app": None}, {"radio_app": self.scratch / "Other.app"}, {"verify_app": refuse}):
            with self.subTest(options=list(options)), self.assertRaises(Blocked):
                self.make("macos", **options).apply("radio_off")
        self.assertEqual(self.commands, [])

    def test_owner_exceptions_are_refused(self):
        for family, name in (("windows", "adapter_absent"), ("macos", "adapter_absent"), ("macos", "synthetic_service_denial")):
            with self.subTest(family=family, name=name), self.assertRaisesRegex(Blocked, "owner exception"):
                self.make(family).apply(name)


class Holder:
    """A fake holder process: it writes HELD (or not) and ends when the release file appears."""

    def __init__(self, argv, status="HELD"):
        self.argv, self.ended = argv, None
        Path(argv[argv.index("-Output") + 1]).write_text(json.dumps({"status": status}))
        self.release = Path(argv[argv.index("-Release") + 1])

    def poll(self):
        if self.release.exists():
            self.ended = 0
        return self.ended

    def terminate(self):
        self.ended = 1


class ServiceHeld(Base):
    def setUp(self):
        super().setUp()
        self.holders, self.status, self.seen_hint = [], "HELD", None

    def run_command(self, argv):
        self.commands.append(argv)
        mode = argv[argv.index("-Mode") + 1]
        out = Path(argv[argv.index("-Output") + 1])
        if mode == "find":
            self.seen_hint = json.loads(Path(argv[argv.index("-Input") + 1]).read_text())["platform_hint"]
            out.write_text(json.dumps({"status": "IDENTIFIED", "device_id": "BluetoothLE#secret"}))
        else:
            out.write_text(json.dumps({"status": "PROBED", "open_status": "SharingViolation"}))
        return 0, "", ""

    def spawn(self, argv, **kw):
        self.holders.append(Holder(argv, self.status))
        return self.holders[-1]

    def held(self):
        service = self.make("windows", spawn=self.spawn)
        service.set_target(HINT)
        service.apply("synthetic_service_denial")
        return service

    def test_one_process_finds_and_another_holds(self):
        service = self.held()
        self.assertEqual([argv[argv.index("-Mode") + 1] for argv in self.commands], ["find"])
        self.assertEqual(len(self.holders), 1)
        self.assertEqual(self.holders[0].argv[self.holders[0].argv.index("-Mode") + 1], "hold")
        self.assertEqual(self.seen_hint, HINT)
        code = service.native_code("synthetic_service_denial")
        self.assertEqual((code["value"], code["name"]), ("SharingViolation", "GattOpenStatus"))
        service.restore("synthetic_service_denial")
        self.assertTrue(service.verify_restored("synthetic_service_denial"))
        self.assertEqual(self.holders[0].ended, 0)

    def test_the_hint_and_the_identifier_are_left_in_no_file(self):
        service = self.held()
        service.restore("synthetic_service_denial")
        text = "".join(p.read_text() for p in self.scratch.rglob("*") if p.is_file())
        self.assertNotIn("0123456789ab", text)
        self.assertNotIn("BluetoothLE#secret", text)

    def test_a_holder_that_does_not_report_held_blocks_and_is_ended(self):
        self.status = "ERROR"
        with self.assertRaisesRegex(Blocked, "HELD"):
            self.held()
        self.assertIsNotNone(self.holders[0].poll())

    def test_a_failed_find_names_the_error_type(self):
        def fails(argv):
            Path(argv[argv.index("-Output") + 1]).write_text(json.dumps({"status": "ERROR", "error_type": "SomeException", "error_line": 42, "error_script": "x.ps1", "detail": "InvalidOperationException Unreachable 0"}))
            return 0, "", ""
        service = self.make("windows", spawn=self.spawn)
        service.run = fails
        service.set_target(HINT)
        with self.assertRaisesRegex(Blocked, "SomeException, x.ps1 line 42, InvalidOperationException Unreachable 0"):
            service.apply("synthetic_service_denial")

    def test_without_the_hint_of_phone_a_it_blocks(self):
        with self.assertRaisesRegex(Blocked, "hint"):
            self.make("windows", spawn=self.spawn).apply("synthetic_service_denial")


class VectorHelper(unittest.TestCase):
    def test_the_metadata_comes_from_a_version_folder(self):
        """The SDK's `Facade` folder sorts after the version folders and holds only forwards."""
        text = (Path(__file__).resolve().parents[1] / "acceptance" / "windows" / "vector-helper.ps1").read_text()
        self.assertIn("$_.Directory.Name -match '^\\d'", text)

    def test_it_reads_the_members_of_winrt_objects_itself(self):
        """PowerShell shows no members of the objects in a WinRT list, so the helper returns what the holder needs."""
        folder = Path(__file__).resolve().parents[1] / "acceptance" / "windows"
        helper, holder = (folder / "vector-helper.ps1").read_text(), (folder / "service-holder.ps1").read_text()
        self.assertIn("public static string FirstDeviceId(", helper)
        self.assertIn("public static IAsyncOperation<GattCommunicationStatus> Subscribe(", helper)
        self.assertIn("[VelesGattVector]::FirstDeviceId($Result)", holder)
        self.assertIn("[VelesGattVector]::Subscribe($Chars)", holder)

    def test_it_assigns_no_variable_that_is_a_parameter_of_the_holder(self):
        """The holder dot-sources the helper, so an assignment there overwrites the holder's parameter."""
        folder = Path(__file__).resolve().parents[1] / "acceptance" / "windows"
        holder = (folder / "service-holder.ps1").read_text()
        parameters = re.findall(r"\[string\]\$(\w+)", holder.split("$ErrorActionPreference")[0])
        assigned = re.findall(r"^\s*\$(\w+)\s*=", (folder / "vector-helper.ps1").read_text(), re.M)
        self.assertEqual(len(parameters), 5)
        self.assertEqual({name.lower() for name in parameters} & {name.lower() for name in assigned}, set())


if __name__ == "__main__":
    unittest.main()

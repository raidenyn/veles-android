import subprocess
import unittest
from pathlib import Path

from otp26 import facts, legs
from otp26.pins import load

SIZE = "App/part. size:    {}/1,536,000 bytes, 40.00%\n"


class FactsTest(unittest.TestCase):
    def test_host_facts_name_the_machine_but_not_its_user_or_host(self):
        got = facts.host_facts(
            cpuinfo="processor : 0\nmodel name\t: Fast CPU 9000\nmodel name\t: Fast CPU 9000\n",
            meminfo="MemTotal:       32872052 kB\n",
            os_release='NAME="X"\nPRETTY_NAME="Ubuntu 24.04"\n',
            kernel="6.1.0",
            cores=16,
        )
        self.assertEqual(
            got,
            {"cpu": "Fast CPU 9000", "cores": 16, "memory_gib": 31.3, "os": "Ubuntu 24.04", "kernel": "6.1.0"},
        )

    def test_missing_lines_are_unknown(self):
        got = facts.host_facts("", "", "", "1", 1)
        self.assertEqual((got["cpu"], got["memory_gib"], got["os"]), ("unknown", None, "unknown"))

    def test_image_sizes_belong_to_the_build_above_them(self):
        log = (
            '@@otp26 {"event": "build", "variant": "plain", "exit": 0}\n'
            + SIZE.format("600,100")
            + '@@otp26 {"event": "build", "variant": "qemu", "exit": 0}\n'
            + SIZE.format("600,200")
        )
        self.assertEqual(facts.image_sizes(log), {"plain": 600100, "qemu": 600200})

    def test_tool_versions_come_from_the_tools(self):
        def runner(command):
            return subprocess.CompletedProcess(command.argv, 0, f"first line of {command.argv[0]}\nsecond\n", "")

        context = legs.Context(Path("/c"), Path("/r"), load(), runner)
        got = facts.tool_facts(context)
        self.assertEqual(got["espflash"], "first line of espflash")
        self.assertEqual(got["rustc_esp"], "first line of rustc")
        self.assertEqual(got["bumble"], load().bumble)
        self.assertEqual(got["esp_idf_commit"], load().idf_commit)
        self.assertIn("second", got["container_packages"])

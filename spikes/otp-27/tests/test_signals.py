import signal
import unittest
from unittest import mock

import harness


class SignalsTest(unittest.TestCase):
    def installed(self, inherited=signal.SIG_DFL):
        handlers = {}
        harness.unwind_on_signals(handlers.__setitem__, lambda number: inherited)
        return handlers

    def test_a_termination_and_a_closed_terminal_unwind_the_run(self):
        self.assertEqual(set(self.installed()), {signal.SIGTERM, signal.SIGHUP})

    def test_a_signal_that_the_caller_ignores_stays_ignored(self):
        self.assertEqual(self.installed(signal.SIG_IGN), {})

    def test_the_handler_interrupts_once(self):
        handler = self.installed()[signal.SIGHUP]
        with mock.patch.object(signal, "signal") as install, self.assertRaises(KeyboardInterrupt):
            handler(signal.SIGHUP, None)
        install.assert_called_once_with(signal.SIGHUP, signal.SIG_IGN)

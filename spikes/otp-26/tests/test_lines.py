import unittest

from otp26.lines import BadLine, parse, split_at_done
from tests import logs


class ParseTest(unittest.TestCase):
    def test_reads_result_lines_among_log_text_with_crlf(self):
        text = "I (12) boot: hello\r\nI (13) x: " + logs.boot("linux") + "\r\n" + logs.done() + "\r\n"
        self.assertEqual([e["event"] for e in parse(text)], ["boot", "done"])

    def test_rejects_cut_malformed_and_unknown_lines(self):
        whole = logs.done()
        for bad in (
            whole[:-4],
            whole + " trailing",
            '@@otp26 [1]',
            '@@otp26 {"event":"surprise"}',
            '@@otp26 {"event":"vector","id":"x"}',
            '@@otp26 {"event":"timing","op":"start","sample":0,"ns":"1"}',
        ):
            with self.subTest(bad=bad), self.assertRaises(BadLine):
                parse(bad + "\n")

    def test_split_at_done_keeps_the_done_line_in_the_head(self):
        head, tail = split_at_done(logs.done() + "\nafter\n")
        self.assertIn("done", head)
        self.assertEqual(tail.strip(), "after")

    def test_split_without_done_has_an_empty_tail(self):
        self.assertEqual(split_at_done("just text\n"), ("just text\n", ""))

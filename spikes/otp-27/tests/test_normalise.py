import unittest

from otp27.normalise import redact_probe, scrub


class ScrubTest(unittest.TestCase):
    def scrubbed(self, text):
        return scrub(text, "/home/ann/repo", "/home/ann/.cache/x", "/home/ann", "ann", "box")

    def test_longest_path_first(self):
        self.assertEqual(self.scrubbed("/home/ann/repo/a /home/ann/.cache/x/b /home/ann/c"),
                         "<repo>/a <cache>/b <home>/c")

    def test_names_as_whole_words(self):
        self.assertEqual(self.scrubbed("ann on box; annex boxes /dev/null"),
                         "<user> on <host>; annex boxes /dev/null")


class RedactProbeTest(unittest.TestCase):
    def test_markers_become_their_count(self):
        self.assertEqual(redact_probe("x markers=VAB,VCD events=1,2"), "x markers=<2> events=1,2")

    def test_peer_prefix_is_removed(self):
        self.assertEqual(redact_probe("revoked peer=1a2b3c4d"), "revoked peer=<peer>")

    def test_other_text_is_kept(self):
        self.assertEqual(redact_probe("ack event=ab"), "ack event=ab")

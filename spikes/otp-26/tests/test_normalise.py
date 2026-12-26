import unittest

from otp26.normalise import scrub


def run(text, user="alice", host="forge"):
    return scrub(text, repo="/home/alice/work/repo", cache="/home/alice/.cache/x", home="/home/alice", user=user, host=host)


class ScrubTest(unittest.TestCase):
    def test_paths_user_and_host_disappear(self):
        text = "/home/alice/work/repo/a /home/alice/.cache/x/b /home/alice/c alice@forge"
        self.assertEqual(run(text), "<repo>/a <cache>/b <home>/c <user>@<host>")

    def test_only_whole_words_are_replaced(self):
        text = "device esp_develop /dev/null"
        self.assertEqual(run(text, user="dev"), text)
        self.assertEqual(run("by dev in /tmp/dev", user="dev"), "by <user> in /tmp/<user>")

    def test_empty_names_change_nothing(self):
        self.assertEqual(run("abc", user="", host=""), "abc")

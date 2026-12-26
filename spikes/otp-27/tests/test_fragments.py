import json
import sys
import unittest

from otp27.paths import REPO, ROOT

sys.path.insert(0, str(ROOT / "link"))
import fragments  # noqa: E402

FIXTURES = json.loads((REPO / "protocol/v1/fixtures/fragmentation.json").read_text())["fixtures"]
EMPTY_FINAL = ("frag-mtu185-final-zero-payload", "frag-r2-mtu517-len1016-empty-final",
               "frag-r2-mtu516-len508-empty-final")
# More than one live transaction, which the phone never sends to a central.
CONCURRENT = ("frag-two-concurrent-incomplete", "frag-third-transaction-cap", "frag-live-transaction-duplicate-ignored")


def single(accepted):
    for fixture in FIXTURES:
        transactions = fixture["input"]["transactions"]
        if fixture["expected"]["accepted"] is accepted and len(transactions) == 1 and fixture["id"] not in CONCURRENT:
            yield fixture["id"], fixture["input"]["mtu"], transactions[0]


def reassemble(mtu, frames):
    receiver = fragments.Reassembly(mtu)
    for frame in frames:
        found = receiver.feed(frame)
    return found


class BudgetTest(unittest.TestCase):
    def test_sizes(self):
        self.assertEqual([fragments.budget(mtu) for mtu in (185, 515, 517)], [178, 508, 508])

    def test_outside_the_profile(self):
        for mtu in (184, 518):
            with self.subTest(mtu=mtu), self.assertRaises(ValueError):
                fragments.budget(mtu)


class SplitTest(unittest.TestCase):
    def test_the_pull_answer_needs_three_fragments_and_comes_back(self):
        record = bytes(range(256)) + bytes(189)
        frames = fragments.split(record, 7, 185)
        self.assertEqual(len(frames), 3)
        self.assertEqual(frames[0][:4], bytes([0x00, 7, 0x01, 0xBD]))
        self.assertEqual(frames[1][:4], bytes([0x01, 7, 0, 0]))
        self.assertEqual(frames[2][:4], bytes([0x82, 7, 0, 0]))
        self.assertEqual(reassemble(185, frames), (record, 3))

    def test_boundary_lengths(self):
        for length in (1, 178, 179, 4096):
            with self.subTest(length=length):
                record = bytes(index % 251 for index in range(length))
                self.assertEqual(reassemble(185, fragments.split(record, 1, 185))[0], record)

    def test_lengths_and_ids_outside_the_frame(self):
        for record, transaction in ((b"", 1), (bytes(4097), 1), (b"a", 0), (b"a", 256)):
            with self.subTest(length=len(record), transaction=transaction), self.assertRaises(ValueError):
                fragments.split(record, transaction, 185)

    def test_canonical_fixtures(self):
        checked = 0
        for name, mtu, transaction in single(accepted=True):
            if name in EMPTY_FINAL:
                continue
            with self.subTest(name=name):
                frames = [bytes.fromhex(text) for text in transaction["fragments"]]
                record, count = reassemble(mtu, frames)
                self.assertEqual(count, len(frames))
                self.assertEqual(fragments.split(record, transaction["transaction_id"], mtu), frames)
                checked += 1
        self.assertGreater(checked, 40)


class ReassemblyTest(unittest.TestCase):
    def test_accepts_an_empty_final_fragment(self):
        seen = [name for name, mtu, t in single(accepted=True) if name in EMPTY_FINAL
                and reassemble(mtu, [bytes.fromhex(text) for text in t["fragments"]])]
        self.assertEqual(sorted(seen), sorted(EMPTY_FINAL))

    def test_every_rejected_fixture_yields_no_record(self):
        for name, mtu, transaction in single(accepted=False):
            with self.subTest(name=name):
                try:
                    found = reassemble(mtu, [bytes.fromhex(text) for text in transaction["fragments"]])
                except fragments.BadFragment:
                    continue
                self.assertIsNone(found)

    def test_malformed(self):
        first, second, last = fragments.split(bytes(445), 7, 185)
        cases = {
            "gap": [first, last],
            "other id": [first, bytes([second[0], 8]) + second[2:]],
            "id zero": [bytes([first[0], 0]) + first[2:]],
            "reserved": [first, second[:2] + b"\x00\x01" + second[4:]],
            "short non-final": [first[:-1]],
            "total zero": [bytes([0x80, 7, 0, 0])],
            "total too large": [bytes([0x80, 7, 0x10, 0x01]) + b"a"],
            "final length": [first, second, last[:-1]],
            "short header": [b"\x80\x07"],
            "continuation without a start": [second],
        }
        for name, frames in cases.items():
            with self.subTest(name=name), self.assertRaises(fragments.BadFragment):
                reassemble(185, frames)

    def test_a_record_after_an_error_is_read(self):
        receiver = fragments.Reassembly(185)
        with self.assertRaises(fragments.BadFragment):
            receiver.feed(b"\x81\x07\x00\x00")
        self.assertEqual(receiver.feed(fragments.split(b"abc", 3, 185)[0]), (b"abc", 1))

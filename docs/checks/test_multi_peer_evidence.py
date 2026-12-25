"""Tests of the comparison of the record traces of several peers."""

import contextlib
import copy
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import multi_peer_evidence  # noqa: E402

LABELS = {"phone-1": "NE2215", "phone-2": "OnePlus 6T"}


def phone_event(peer, kind, at, sha, size=10, label=None, code=None):
    return {"peer": peer, "kind": kind, "epoch_ms": at, "elapsed_ms": at, "code": code,
            "bytes": size, "label": label, "sha256": sha}


class Case:
    """A case in memory: each exchange adds the two records of one link to both ends."""

    def __init__(self, clock="phone", phones=("phone-1",), pages=("windows", "macos")):
        self.clock, self.links, self.overlap, self.fault = clock, 2, 100, None
        self.phones = {name: self.trace() for name in phones}
        self.pages = {name: {"entries": [], "truncated": False, "phones": {}} for name in pages}
        self.count = 0
        # A second file of the first phone, as after its app was killed.
        self.later = None

    @staticmethod
    def trace():
        return {"transport_events": [], "telemetry_peers": [], "telemetry_truncated": False,
                "telemetry_peers_dropped": 0}

    def exchange(self, page, at, phone="phone-1", peer=None, handle=None):
        peer = peer or "peer-" + page
        handle = handle or "%s-%s" % (page, phone)
        self.pages[page]["phones"][handle] = LABELS[phone]
        self.record(page, handle, "in", phone, peer, at)
        self.record(page, handle, "out", phone, peer, at)

    def record(self, page, handle, direction, phone, peer, at):
        events = self.phones[phone]["transport_events"]
        if not any(e["peer"] == peer for e in events):
            events.append(phone_event(peer, "connected", at, None))
        self.count += 1
        sha = "sha-%d" % self.count
        kind, label = ("reply_queue", "accepted") if direction == "in" else ("record_complete", None)
        self.phones[phone]["transport_events"].append(phone_event(peer, kind, at, sha, label=label))
        self.pages[page]["entries"].append(
            {"at": at, "direction": direction, "handle": handle, "bytes": 10, "sha256": sha})

    def run(self):
        with tempfile.TemporaryDirectory() as folder:
            spec = {"case": "t", "clock": self.clock, "links": self.links,
                    "min_overlap_ms": self.overlap,
                    "phones": [{"name": n, "label": LABELS[n], "files": [n + ".json"]}
                               for n in self.phones],
                    "pages": [{"name": n, "file": n + ".json"} for n in self.pages]}
            if self.fault:
                spec["fault"] = self.fault
            extra = []
            if self.later:
                spec["phones"][0]["files"].append("later.json")
                extra = [("later", self.later)]
            for name, content in [("case", spec), *self.phones.items(), *self.pages.items(), *extra]:
                with open(os.path.join(folder, name + ".json"), "w") as handle:
                    json.dump(content, handle)
            return run(os.path.join(folder, "case.json"))


def run(path):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        status = multi_peer_evidence.main([path])
    return status, json.loads(out.getvalue())


def two_computers():
    case = Case()
    for page in ("windows", "macos"):
        case.exchange(page, 1000)
        case.exchange(page, 1500)
        case.exchange(page, 2000)
    return case


def two_phones():
    case = Case(clock="page", phones=("phone-1", "phone-2"), pages=("windows",))
    for phone in ("phone-1", "phone-2"):
        for at in (1000, 1500, 2000):
            case.exchange("windows", at, phone=phone, peer="peer-w")
    return case


def faulted():
    case = two_computers()
    case.fault = {"page": "macos", "phone": "phone-1", "from_ms": 1400, "to_ms": 1600}
    return case


def events(case, phone="phone-1"):
    return case.phones[phone]["transport_events"]


def entries(case, page="windows"):
    return case.pages[page]["entries"]


class VerdictTest(unittest.TestCase):
    def assert_fails(self, case, fragment):
        status, verdict = case.run()
        self.assertEqual(1, status, verdict)
        self.assertTrue(any(fragment in each for each in verdict["violations"]), verdict)

    def assert_passes(self, case):
        status, verdict = case.run()
        self.assertEqual(0, status, verdict)
        return verdict

    def test_two_computers_of_one_phone_pass(self):
        verdict = self.assert_passes(two_computers())
        self.assertEqual([3, 3], [link["in"] for link in verdict["links"]])
        self.assertEqual(1000, verdict["overlap_ms"])

    def test_two_phones_of_one_page_pass(self):
        self.assert_passes(two_phones())

    def test_truncated_phone_trace_fails(self):
        case = two_computers()
        case.phones["phone-1"]["telemetry_truncated"] = True
        self.assert_fails(case, "truncated")

    def test_dropped_phone_peers_fail(self):
        case = two_computers()
        case.phones["phone-1"]["telemetry_peers_dropped"] = 1
        self.assert_fails(case, "truncated")

    def test_truncated_page_trace_fails(self):
        case = two_computers()
        case.pages["windows"]["truncated"] = True
        self.assert_fails(case, "truncated")

    def test_trace_that_starts_in_the_middle_of_a_session_fails(self):
        case = two_computers()
        case.phones["phone-1"]["transport_events"] = [
            e for e in events(case) if e["kind"] != "connected"]
        self.assert_fails(case, "starts in the middle of a session")

    def test_a_connect_after_the_first_record_is_too_late(self):
        case = two_computers()
        events(case).append(events(case).pop(0))
        self.assert_fails(case, "starts in the middle of a session")

    def test_later_file_of_the_killed_phone_may_start_in_a_session(self):
        case = faulted()
        later = case.trace()
        later["transport_events"] = [
            e for e in events(case) if e["peer"] == "peer-macos" and e["kind"] != "connected"
            and e["elapsed_ms"] == 2000]
        case.phones["phone-1"]["transport_events"] = [
            e for e in events(case) if e not in later["transport_events"]]
        case.later = later
        self.assert_passes(case)
        case.fault = None
        self.assert_fails(case, "starts in the middle of a session")

    def test_page_record_without_twin_fails(self):
        case = two_computers()
        events(case).pop(1)
        self.assert_fails(case, "page record without a twin")

    def test_twin_of_another_size_fails(self):
        case = two_computers()
        events(case)[1]["bytes"] = 11
        self.assert_fails(case, "size or direction")

    def test_twin_of_the_other_direction_fails(self):
        case = two_computers()
        entries(case)[0]["direction"] = "out"
        self.assert_fails(case, "size or direction")

    def test_one_hash_at_two_peers_fails(self):
        case = two_computers()
        events(case).append(dict(events(case)[1], peer="peer-other"))
        self.assert_fails(case, "two phone peers")

    def test_one_hash_on_two_handles_fails(self):
        case = two_computers()
        entries(case).append(dict(entries(case)[0], handle="another"))
        self.assert_fails(case, "two handles")

    def test_handle_with_records_of_two_peers_fails(self):
        case = two_computers()
        events(case)[1]["peer"] = "peer-other"
        self.assert_fails(case, "records of two peers")

    def test_handle_with_the_label_of_the_other_phone_fails(self):
        case = two_phones()
        case.pages["windows"]["phones"]["windows-phone-1"] = LABELS["phone-2"]
        self.assert_fails(case, "label")

    def test_peer_used_by_two_pages_fails(self):
        case = two_computers()
        case.exchange("macos", 1600, peer="peer-windows", handle="second")
        self.assert_fails(case, "two pages")

    def test_fewer_links_than_asked_fails(self):
        case = two_computers()
        case.links = 3
        self.assert_fails(case, "links")

    def test_overlap_one_millisecond_short_fails(self):
        case = two_computers()
        case.overlap = 1001
        self.assert_fails(case, "overlap")

    def test_accepted_phone_record_without_twin_fails(self):
        case = two_computers()
        events(case).append(phone_event("peer-windows", "reply_queue", 1700, "lost", label="accepted"))
        self.assert_fails(case, "phone record without a twin")

    def test_refused_reply_needs_no_twin(self):
        case = two_computers()
        events(case).append(phone_event("peer-windows", "reply_queue", 1700, "no", label="busy"))
        self.assert_passes(case)

    def test_healthy_link_without_a_record_of_each_direction_fails(self):
        for direction in ("in", "out"):
            case = faulted()
            gone = [e for e in entries(case) if e["at"] == 1500 and e["direction"] == direction]
            case.pages["windows"]["entries"] = [e for e in entries(case) if e not in gone]
            case.phones["phone-1"]["transport_events"] = [
                e for e in events(case) if e["sha256"] != gone[0]["sha256"]]
            self.assert_fails(case, "no '%s' record in the fault window" % direction)

    def test_healthy_link_with_a_disconnect_in_the_window_fails(self):
        case = faulted()
        events(case).append(phone_event("peer-windows", "disconnected", 1500, None))
        self.assert_fails(case, "disconnected")

    def test_missing_twins_on_the_disturbed_link_are_counted(self):
        case = faulted()
        events(case).append(phone_event("peer-macos", "reply_queue", 1700, "lost", label="accepted"))
        entries(case, "macos").append(
            {"at": 1700, "direction": "out", "handle": "macos-phone-1", "bytes": 10, "sha256": "x"})
        self.assertEqual(2, self.assert_passes(case)["unmatched_disturbed"])

    def test_crossing_on_the_disturbed_link_fails(self):
        case = faulted()
        events(case)[-1]["peer"] = "peer-windows"
        self.assert_fails(case, "records of two peers")

    def test_handle_without_any_twin_passes_only_for_the_disturbed_phone(self):
        silent = {"at": 1700, "direction": "out", "handle": "silent", "bytes": 10, "sha256": "x"}
        case = faulted()
        entries(case, "macos").append(silent)
        case.pages["macos"]["phones"]["silent"] = LABELS["phone-1"]
        self.assert_passes(case)
        healthy = copy.deepcopy(case)
        healthy.fault = None
        self.assert_fails(healthy, "without a twin")

    def test_handle_without_a_label_passes_only_on_the_disturbed_link(self):
        case = faulted()
        del case.pages["macos"]["phones"]["macos-phone-1"]
        self.assertEqual(["macos-phone-1"], self.assert_passes(case)["unlabelled_handles"])
        del case.pages["windows"]["phones"]["windows-phone-1"]
        self.assert_fails(case, "label")

    def test_two_phones_may_see_one_computer_under_one_address(self):
        case = two_phones()
        case.links = 2
        self.assertEqual(2, len(self.assert_passes(case)["links"]))

    def test_successive_peers_of_one_page_count_as_one_pair(self):
        case = two_computers()
        case.exchange("macos", 2500, peer="peer-macos-again", handle="second")
        case.links = 3
        self.assert_fails(case, "links")

    def test_codes_and_dropped_callbacks_are_listed_not_judged(self):
        case = two_computers()
        events(case).append(phone_event("peer-windows", "notify_api", 1700, None, code=201))
        case.phones["phone-1"]["telemetry_peers"].append(
            {"peer": "peer-windows", "pending_unresolved": 0, "pending_dropped": 1})
        link = self.assert_passes(case)["links"][-1]
        windows = [l for l in self.assert_passes(case)["links"] if l["page"] == "windows"][0]
        self.assertIsNotNone(link)
        self.assertEqual([201], windows["codes"])
        self.assertEqual(1, windows["pending_dropped"])


class InputTest(unittest.TestCase):
    def test_a_missing_file_or_key_is_unusable(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "case.json")
            self.assertEqual(2, run(path)[0])
            with open(path, "w") as handle:
                json.dump({"case": "t"}, handle)
            self.assertEqual(2, run(path)[0])


if __name__ == "__main__":
    unittest.main()

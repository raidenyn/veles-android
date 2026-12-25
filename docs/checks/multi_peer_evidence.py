#!/usr/bin/env python3
"""Compare the record traces of phones and pages for a check with several peers.

``python3 -I docs/checks/multi_peer_evidence.py <case.json>`` prints one JSON verdict and
exits 0 for ``pass``, 1 for ``fail`` and 2 for unusable input. The traces hold hashes, sizes
and times of protected records, never record bytes.

A record the phone accepted for sending (``reply_queue``) is the twin of an ``in`` record of a
page; a record the phone completed (``record_complete``) is the twin of an ``out`` record.
"""

import argparse
import json
import os
import sys

# The phone's event kind and label of each page direction.
PHONE_KINDS = {("reply_queue", "accepted"): "in", ("record_complete", None): "out"}
CODE_KINDS = ("notify_api", "notify_callback")
# On the phone's clock times are since boot; on the page's clock they are wall times.
TIME_KEYS = {"phone": "elapsed_ms", "page": "epoch_ms"}


def read_json(folder, name):
    with open(os.path.join(folder, name), encoding="utf-8") as handle:
        return json.load(handle)


class Case:
    """The loaded files and the findings about them."""

    def __init__(self, path):
        folder = os.path.dirname(os.path.abspath(path))
        spec = read_json(folder, os.path.basename(path))
        self.spec = spec
        self.time_key = TIME_KEYS[spec["clock"]]
        self.fault = spec.get("fault")
        self.labels = {phone["name"]: phone["label"] for phone in spec["phones"]}
        self.phones = {phone["name"]: [read_json(folder, name) for name in phone["files"]]
                       for phone in spec["phones"]}
        self.pages = {page["name"]: read_json(folder, page["file"]) for page in spec["pages"]}
        self.violations = []
        self.unlabelled = []
        self.unmatched = 0

    def fail(self, text):
        self.violations.append(text)


def phone_events(case):
    for phone, files in case.phones.items():
        for trace in files:
            for event in trace["transport_events"]:
                yield phone, event


def page_entries(case):
    for page, trace in case.pages.items():
        for entry in trace["entries"]:
            yield page, entry


def check_complete(case):
    for phone, files in case.phones.items():
        if any(t["telemetry_truncated"] or t["telemetry_peers_dropped"] for t in files):
            case.fail("truncated trace of %s" % phone)
    for page, trace in case.pages.items():
        if trace["truncated"]:
            case.fail("truncated trace of %s" % page)


def late_peers(trace):
    """The peers of one phone file whose first record comes before their connection."""
    connected, late = set(), set()
    for event in trace["transport_events"]:
        if event["kind"] == "connected":
            connected.add(event["peer"])
        elif (event["kind"], event["label"]) in PHONE_KINDS and event["peer"] not in connected:
            late.add(event["peer"])
    return late


def check_started_in_time(case):
    """A trace that starts in a session misses the handshake. Only the later files of the
    disturbed phone, taken after its app came back, may do so."""
    for phone, files in case.phones.items():
        disturbed = case.fault is not None and phone == case.fault["phone"]
        for trace in files[:1] if disturbed else files:
            for peer in sorted(late_peers(trace)):
                case.fail("the trace of %s starts in the middle of a session of %s" % (phone, peer))


def phone_records(case):
    """hash -> (direction, size, (phone, peer)) of every record the phones saw."""
    records = {}
    for phone, event in phone_events(case):
        direction = PHONE_KINDS.get((event["kind"], event["label"]))
        if direction is None:
            continue
        peer = (phone, event["peer"])
        known = records.setdefault(event["sha256"], (direction, event["bytes"], peer))
        if known[2] != peer:
            case.fail("one record at two phone peers: %s and %s" % (known[2], peer))
    return records


def check_one_handle(case):
    handles = {}
    for page, entry in page_entries(case):
        handle = (page, entry["handle"])
        if handles.setdefault(entry["sha256"], handle) != handle:
            case.fail("one record on two handles: %s and %s" % (handles[entry["sha256"]], handle))


def twins(case, records):
    """(page, handle) -> the phone peers its records have twins at, and its lone records."""
    handles = {}
    for page, entry in page_entries(case):
        peers, lone = handles.setdefault((page, entry["handle"]), (set(), []))
        twin = records.get(entry["sha256"])
        if twin is None:
            lone.append(entry)
            continue
        if twin[:2] != (entry["direction"], entry["bytes"]):
            case.fail("twin of another size or direction on %s %s" % (page, entry["handle"]))
        peers.add(twin[2])
    return handles


def disturbed_pair(case):
    return None if case.fault is None else (case.fault["phone"], case.fault["page"])


def check_label(case, handle, pair):
    page, name = handle
    label = case.pages[page]["phones"].get(name)
    if label == case.labels[pair[0]]:
        return
    if label is None and pair == disturbed_pair(case):
        case.unlabelled.append(name)
        return
    case.fail("label of %s %s is %s, not the phone's" % (page, name, label))


def check_lone(case, handle, lone, pair):
    if not lone:
        return
    if pair is not None and pair == disturbed_pair(case):
        case.unmatched += len(lone)
    else:
        case.fail("page record without a twin on %s %s" % handle)


def silent_pair(case, handle):
    """The pair of a handle with no twin at all: only the disturbed one can explain it."""
    page, name = handle
    pair = disturbed_pair(case)
    if pair is None or page != pair[1]:
        return None
    return pair if case.pages[page]["phones"].get(name) == case.labels[pair[0]] else None


def links(case, handles):
    """(phone, peer) -> page, from the handles; checks each handle on the way."""
    pages = {}
    for handle, (peers, lone) in handles.items():
        if len(peers) > 1:
            case.fail("a handle holds records of two peers: %s %s" % handle)
            continue
        if not peers:
            check_lone(case, handle, lone, silent_pair(case, handle))
            continue
        peer = next(iter(peers))
        if pages.setdefault(peer, handle[0]) != handle[0]:
            case.fail("one phone peer is used by two pages: %s" % (peer,))
        check_label(case, handle, (peer[0], handle[0]))
        check_lone(case, handle, lone, (peer[0], handle[0]))
    return pages


def check_phone_records(case, records, pages):
    seen = {entry["sha256"] for _, entry in page_entries(case)}
    pair = disturbed_pair(case)
    for sha, (_, _, peer) in records.items():
        if sha in seen:
            continue
        # A peer without any twin has no known page: the disturbed phone's may be the new one.
        page = pages.get(peer)
        if pair is not None and peer[0] == pair[0] and page in (None, pair[1]):
            case.unmatched += 1
        else:
            case.fail("phone record without a twin at peer %s" % (peer,))


def times_of_pairs(case, records, pages):
    """(phone, page) -> the times of its records on the case's clock."""
    pairs = {}
    if case.spec["clock"] == "phone":
        for phone, event in phone_events(case):
            page = pages.get((phone, event["peer"]))
            if page is not None and (event["kind"], event["label"]) in PHONE_KINDS:
                pairs.setdefault((phone, page), []).append(event["elapsed_ms"])
        return pairs
    for page, entry in page_entries(case):
        twin = records.get(entry["sha256"])
        if twin is not None:
            pairs.setdefault((twin[2][0], page), []).append(entry["at"])
    return pairs


def overlap(case, pairs):
    if len(pairs) < case.spec["links"]:
        case.fail("%d links, %d asked" % (len(pairs), case.spec["links"]))
    if not pairs:
        return 0
    length = min(max(t) for t in pairs.values()) - max(min(t) for t in pairs.values())
    if length < case.spec["min_overlap_ms"]:
        case.fail("overlap of %d ms, %d asked" % (length, case.spec["min_overlap_ms"]))
    return length


def in_window(case, time):
    return case.fault["from_ms"] <= time <= case.fault["to_ms"]


def phone_clock_directions(case, pages, pair):
    seen = set()
    for phone, event in phone_events(case):
        direction = PHONE_KINDS.get((event["kind"], event["label"]))
        ours = (phone, pages.get((phone, event["peer"]))) == pair
        if ours and direction and in_window(case, event["elapsed_ms"]):
            seen.add(direction)
    return seen


def page_clock_directions(case, records, pair):
    seen = set()
    for page, entry in page_entries(case):
        twin = records.get(entry["sha256"])
        if twin and (twin[2][0], page) == pair and in_window(case, entry["at"]):
            seen.add(entry["direction"])
    return seen


def fault_window(case, records, pages, pairs):
    if case.fault is None:
        return
    for pair in sorted(pairs):
        if pair == disturbed_pair(case):
            continue
        if case.spec["clock"] == "phone":
            seen = phone_clock_directions(case, pages, pair)
        else:
            seen = page_clock_directions(case, records, pair)
        for direction in ("in", "out"):
            if direction not in seen:
                case.fail("healthy link %s has no '%s' record in the fault window" % (pair, direction))
    for phone, event in phone_events(case):
        page = pages.get((phone, event["peer"]))
        healthy = page is not None and (phone, page) != disturbed_pair(case)
        if healthy and event["kind"] == "disconnected" and in_window(case, event[case.time_key]):
            case.fail("healthy link %s disconnected in the fault window" % ((phone, page),))


def link_report(case, records, pages, peer):
    phone, name = peer
    page = pages[peer]
    events = [e for owner, e in phone_events(case) if owner == phone and e["peer"] == name]
    states = [p for files in case.phones[phone] for p in files["telemetry_peers"] if p["peer"] == name]
    shas = [entry for _, entry in page_entries(case) if records.get(entry["sha256"], (0, 0, 0))[2] == peer]
    return {
        "phone": phone,
        "peer": name,
        "page": page,
        "in": sum(1 for entry in shas if entry["direction"] == "in"),
        "out": sum(1 for entry in shas if entry["direction"] == "out"),
        "codes": sorted({e["code"] for e in events if e["kind"] in CODE_KINDS and e["code"]}),
        "pending_unresolved": sum(p.get("pending_unresolved", 0) for p in states),
        "pending_dropped": sum(p.get("pending_dropped", 0) for p in states),
    }


def verdict(case):
    check_complete(case)
    check_started_in_time(case)
    records = phone_records(case)
    check_one_handle(case)
    pages = links(case, twins(case, records))
    check_phone_records(case, records, pages)
    pairs = times_of_pairs(case, records, pages)
    length = overlap(case, pairs)
    fault_window(case, records, pages, pairs)
    return {
        "case": case.spec["case"],
        "verdict": "fail" if case.violations else "pass",
        "links": [link_report(case, records, pages, peer) for peer in sorted(pages, key=lambda p: (pages[p], p))],
        "overlap_ms": length,
        "unmatched_disturbed": case.unmatched,
        "unlabelled_handles": sorted(case.unlabelled),
        "violations": case.violations,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("case")
    arguments = parser.parse_args(argv)
    try:
        result = verdict(Case(arguments.case))
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(json.dumps({"verdict": "unusable", "error": repr(error)}))
        return 2
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if result["verdict"] == "pass" else 1


if __name__ == "__main__":
    sys.exit(main())

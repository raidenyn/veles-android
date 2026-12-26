"""A good run's trace, with chosen fields replaced."""

import json

GOOD = (
    ("booted", {"api": 36, "seconds": 37}),
    ("sharing", {}),
    ("connected", {"mtu": 517, "found_ms": 100}),
    ("wrong-code", {"failed": True, "client_peers": 0, "phone_peer": False}),
    ("enrolled", {"client": "active", "phone": "ACTIVE", "same_fingerprint": True, "ended_by": "client"}),
    ("session", {"class": "FULL", "mtu": 517, "prefix_changed": None}),
    ("session", {"class": "FULL", "mtu": 185, "prefix_changed": True}),
    ("pulled", {"count": 5, "same_events": True, "bytes": 445, "fragments": 3}),
    ("pushed", {"same_event": True, "lifetime": 599}),
    ("acked", {"phone_logged": True}),
    ("revoked", {"phone_logged": True}),
    ("rejected", {"frame_type": 15, "protected_records": 0, "closed": True}),
    ("done", {}),
)


def records(changes=None):
    changes = changes or {}
    seen_session = False
    result = []
    for position, (step, fields) in enumerate(GOOD):
        key = step
        if step == "session":
            key, seen_session = ("session2" if seen_session else "session"), True
        result.append({"step": step, "ms": position * 10, **fields, **changes.get(key, {})})
    return result


def lines(items):
    return "".join(json.dumps(item) + "\n" for item in items)


def good_run(**changes):
    return lines(records(changes))

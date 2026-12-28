"""What the two-phone rig asks of the running fixtures: the capacity and write counter of the bridge's own peer,
and the unrelated advertiser of the scan control (design D5). The one command to a phone is in rig.py."""
import time

from .errors import Blocked

# The fixture's `holdUnrelatedAdvertiser`: another service than the Veles one.
UNRELATED_SERVICE_UUID = "8e40ffff-8f3c-4d1a-b64a-8e3c9b0d2a51"
SETTLE_MS = 2000  # a write that arrives late is still in a sample this long after the bridge's answer


class LinkCounters:
    """Capacity and write counter of the peer that was bound to the slot by bytes."""

    def __init__(self, rig, clock=time.time, sleep=time.sleep):
        self.rig, self.clock, self.sleep = rig, clock, sleep

    def _sample(self, slot, peer):
        """(sample time, the counters of `peer`, peers that the fixture could not count)."""
        view = self.rig.fixture_view(slot)
        if view["transport"] is None:
            raise Blocked(f"phone {slot}: this fixture writes no link counters")
        entry = next((p for p in view["transport"] if p["peer"] == peer), None)
        if entry is None:
            raise Blocked(f"phone {slot}: the fixture has no counters for the bridge's own peer")
        return view["sampled_ms"], entry, view["peers_dropped"]

    def capacity(self, slot, connection):
        peer = self.rig.peer_by_connection.get(connection)
        if peer is None:
            raise Blocked(f"phone {slot}: the connection was not bound to a peer by bytes")
        _, entry, _ = self._sample(slot, peer)
        if entry["mtu"] is None:
            raise Blocked(f"phone {slot}: the fixture reported no MTU for the bridge's peer")
        return {"kind": "att_mtu", "value": entry["mtu"]}

    def writes(self, slot, since_ms=None):
        """Writes that arrived from the bridge's peer. With `since_ms` (host time) the value comes from the first
        sample that was taken late enough after that time."""
        peer = self.rig.peer_by_slot.get(slot)
        if peer is None:
            raise Blocked(f"phone {slot}: no peer is bound to this slot")
        offset, uncertainty = self.rig.clock_by_slot[slot]
        deadline = self.clock() + self.rig.cfg.io_timeout_s
        while True:
            sampled, entry, dropped = self._sample(slot, peer)
            if dropped:
                raise Blocked(f"phone {slot}: the fixture could not count every peer ({dropped} dropped)")
            if since_ms is None or sampled - offset >= since_ms + SETTLE_MS + uncertainty:
                return entry["inbound_total"]
            if self.clock() >= deadline:
                raise Blocked(f"phone {slot}: no fixture sample late enough after the bridge's answer")
            self.sleep(0.2)


class UnrelatedAdvertiser:
    """Phone B advertises another service. The rig first finds it with that service, then scans for Veles."""

    service_uuid = UNRELATED_SERVICE_UUID

    def __init__(self):
        self.other = set()

    def __call__(self, devices):
        """True when the Veles scan shows one device and none of the advertiser's."""
        shown = {identity for event in devices for identity in identities(event)}
        return not (shown & self.other) and len({e.get("device_handle") for e in devices}) == 1


def identities(event):
    return {(key, event[key]) for key in ("device_handle", "platform_hint") if event.get(key)}

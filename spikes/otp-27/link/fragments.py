"""The record fragmentation of the Veles GATT profile, revision 2 (OTP2-GAT-010)."""

MAX_RECORD = 4096
_HEADER = 4
_FINAL = 0x80


class BadFragment(ValueError):
    """A fragment that breaks the framing; the transaction is discarded."""


def budget(mtu):
    """The payload bytes of one fragment at this ATT MTU."""
    if not 185 <= mtu <= 517:
        raise ValueError(f"MTU {mtu} is outside the profile")
    return min(mtu - 3, 512) - _HEADER


def split(record, transaction, mtu):
    if not 1 <= len(record) <= MAX_RECORD or not 1 <= transaction <= 255:
        raise ValueError("record length or transaction id outside the frame")
    size = budget(mtu)
    pieces = [record[start:start + size] for start in range(0, len(record), size)]
    frames = []
    for index, piece in enumerate(pieces):
        final = _FINAL if index == len(pieces) - 1 else 0
        tail = len(record).to_bytes(2) if index == 0 else bytes(2)
        frames.append(bytes([final | index, transaction]) + tail + piece)
    return frames


class Reassembly:
    """One transaction at a time, which is all the phone sends to one central."""

    def __init__(self, mtu):
        self._size = budget(mtu)
        self._reset()

    def _reset(self):
        self._transaction = None
        self._total = 0
        self._count = 0
        self._data = b""

    def feed(self, fragment):
        """The record and its fragment count once complete, else None."""
        try:
            final = self._accept(fragment)
        except BadFragment:
            self._reset()
            raise
        if not final:
            return None
        found = (self._data, self._count)
        self._reset()
        return found

    def _start(self, transaction, total):
        if transaction == 0 or not 1 <= total <= MAX_RECORD:
            raise BadFragment("transaction id or total length")
        self._transaction, self._total = transaction, total

    def _continue(self, transaction, reserved):
        if transaction != self._transaction or reserved != 0:
            raise BadFragment("transaction id or reserved bytes")

    def _accept(self, fragment):
        if len(fragment) < _HEADER:
            raise BadFragment("short header")
        final, index = bool(fragment[0] & _FINAL), fragment[0] & ~_FINAL
        if index != self._count:
            raise BadFragment("fragment index")
        tail = int.from_bytes(fragment[2:4])
        if index == 0:
            self._start(fragment[1], tail)
        else:
            self._continue(fragment[1], tail)
        self._add(fragment[_HEADER:], final)
        return final

    def _add(self, payload, final):
        remaining = self._total - len(self._data)
        wanted = remaining if final else self._size
        if len(payload) != wanted or not len(payload) <= min(self._size, remaining):
            raise BadFragment("payload length")
        self._data += payload
        self._count += 1

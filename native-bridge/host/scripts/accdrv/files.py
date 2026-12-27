"""The one way evidence files are written: completely, never over another file, and read back."""
import hashlib
import os

from .errors import Blocked


def _flags():
    """Read at each call: without O_BINARY, Windows would translate line ends."""
    return os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)


def _write_all(fd, data, os_write):
    view = memoryview(data)
    while view:
        written = os_write(fd, view)
        if written <= 0:
            raise Blocked("a write of 0 bytes: the file cannot be written completely")
        view = view[written:]


def write_new(path, data, *, os_write=None, before_read_back=None):
    """Create `path` with `data` and return the hash of what is read back from disk. Raises FileExistsError when
    something is already there, Blocked when the stored bytes are not the given bytes."""
    fd = os.open(path, _flags(), 0o600)
    try:
        _write_all(fd, data, os_write or os.write)
        os.fsync(fd)
    finally:
        os.close(fd)
    if before_read_back is not None:
        before_read_back()
    with open(path, "rb") as stored:
        back = stored.read()
    if back != data:
        raise Blocked(f"{os.path.basename(path)} does not hold what was written to it")
    return hashlib.sha256(back).hexdigest()

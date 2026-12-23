"""Checkout discovery and a bounded file lock, shared by the repository's scripts.

Stdlib only; Python 3.8 compatible.
"""
import os
import subprocess
import time

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None
try:
    import msvcrt
except ImportError:  # POSIX
    msvcrt = None

RULES_DIR = ".agents/hooked-rules"
# Variables that select or relocate the repository; git honours them over ``-C``, so a host started from
# a git hook could otherwise point its caller at an unrelated checkout. GIT_CEILING_DIRECTORIES is kept:
# it can only make discovery fail.
GIT_SELECTION_VARIABLES = (
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX",
)
GIT_TIMEOUT_SECONDS = 5  # a runtime bound on the one git call, not test timing
# The first stderr line (LC_ALL=C) of a ``git rev-parse`` run outside a work tree: a pass, not a failure.
NON_CHECKOUT_DIAGNOSTICS = (
    "fatal: not a git repository",
    "fatal: this operation must be run in a work tree",
)
LOCK_RETRY_SECONDS = 0.1


class CheckoutError(Exception):
    """Checkout discovery that failed for a reason other than "not a checkout"."""


def discover_checkout(cwd):
    """``(toplevel, common_dir)`` of the checkout holding ``cwd``; None only for a genuine non-checkout.

    One ``git rev-parse`` answers; ``common_dir`` is absolute, resolved against ``cwd`` when git prints
    it relative. None means pass silently: git reports "not a git repository" or the top level has no
    ``.agents/hooked-rules/`` directory. Only the first line of git's stderr is classified, anchored at
    its start (``NON_CHECKOUT_DIAGNOSTICS``), so a quoted path cannot pass for a diagnostic.
    ``CheckoutError`` for anything else: an invalid ``cwd`` (``fatal: cannot change to``), git
    missing or timing out, any other git failure or unexpected output. git runs under ``LC_ALL=C`` so
    its message is not translated.
    """
    if not isinstance(cwd, str) or not cwd or "\0" in cwd:
        raise CheckoutError("invalid cwd %r" % (cwd,))
    environment = dict(
        (name, value) for name, value in os.environ.items() if name not in GIT_SELECTION_VARIABLES
    )
    environment["LC_ALL"] = "C"
    environment.pop("LANGUAGE", None)
    try:
        completed = subprocess.run(
            ["git", "-C", cwd, "rev-parse", "--show-toplevel", "--git-common-dir"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=environment,
            timeout=GIT_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        raise CheckoutError("git could not run: %s: %s" % (type(error).__name__, error))
    if completed.returncode != 0:
        diagnostic = (completed.stderr or b"").decode("utf-8", "replace")
        first_line = diagnostic.splitlines()[0] if diagnostic else ""
        if first_line.startswith(NON_CHECKOUT_DIAGNOSTICS):
            return None
        raise CheckoutError(
            "git rev-parse failed with exit %d: %s"
            % (completed.returncode, (completed.stderr or b"").decode("utf-8", "replace").strip())
        )
    try:
        lines = completed.stdout.decode("utf-8").splitlines()
    except UnicodeDecodeError:
        raise CheckoutError("git printed paths that are not UTF-8")
    if len(lines) != 2 or not lines[0] or not lines[1]:
        raise CheckoutError("unexpected git rev-parse output %r" % (lines,))
    toplevel = lines[0]
    common_dir = os.path.normpath(os.path.join(os.path.abspath(cwd), lines[1]))
    if not os.path.isdir(os.path.join(toplevel, *RULES_DIR.split("/"))):
        return None
    return toplevel, common_dir


class LockTimeout(Exception):
    """A lock that stayed busy for every bounded, non-blocking try."""


class FileLock(object):
    """An exclusive lock on one file, taken by non-blocking tries separated by ``sleep``.

    ``attempts`` tries are made; ``sleep(LOCK_RETRY_SECONDS)`` runs between two tries, never after the
    last one, and ``LockTimeout`` follows the last failed try. POSIX uses ``fcntl.flock``; Windows uses
    ``msvcrt.locking`` on the first byte (a lock past the end of an empty file is allowed there).
    """

    def __init__(self, path, sleep=time.sleep, attempts=50):
        self.path = path
        self.sleep = sleep
        self.attempts = max(1, attempts)
        self.fd = None

    def _try(self):
        """The open descriptor when the lock is taken, None when it is busy or the file was replaced."""
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            if fcntl is not None:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        except OSError:
            os.close(fd)
            return None
        if fcntl is not None:
            # A pruner may have unlinked the file between our open and our lock; a lock on an
            # unlinked file excludes nobody, so take it again on the file that is now there.
            try:
                same = os.path.samestat(os.fstat(fd), os.stat(self.path))
            except OSError:
                same = False
            if not same:
                os.close(fd)
                return None
        return fd

    def __enter__(self):
        for attempt in range(self.attempts):
            if attempt:
                self.sleep(LOCK_RETRY_SECONDS)
            fd = self._try()
            if fd is not None:
                self.fd = fd
                return self
        raise LockTimeout(self.path)

    def __exit__(self, *exc_info):
        fd, self.fd = self.fd, None
        if fd is None:
            return False
        try:
            if fcntl is None:
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        finally:
            os.close(fd)  # closing also drops a flock
        return False

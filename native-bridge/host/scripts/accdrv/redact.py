"""Private values never reach a record: handles become stable aliases, hints and labels and identities become keyed
hashes, and the login name leaves paths. The key stays with the run set and is written nowhere."""
import hashlib
import hmac
import re
from pathlib import PurePosixPath

from .errors import Refused

HANDLE_KEYS = {"connection_handle": "connection", "device_handle": "device", "scan_handle": "scan"}
HINT_KEYS = ("platform_hint", "hint")  # addresses: replaced wherever they appear
LABEL_KEYS = ("label",)  # device names: ordinary words, so replaced only as the value of their key
ACCOUNT_SID = re.compile(r"S-1-(?:5-21|12-1)(?:-\d+){3,4}")  # a Windows account, as registry paths name it
MIN_SECRET = 4  # shorter strings occur by chance inside other values


class Redactor:
    def __init__(self, key, login=None):
        self._key, self._login = bytes(key), login
        self._aliases = {}  # raw value -> alias
        self._counts = {}

    def identity(self, domain, raw):
        return hmac.new(self._key, f"{domain}\0{raw}".encode("utf-8", "surrogateescape"), hashlib.sha256).hexdigest()

    def path(self, text):
        if not self._login:
            return text
        name = re.escape(self._login)
        return re.sub(rf"(?i)([/\\](?:home|users)[/\\]){name}(?=[/\\]|$)", r"\1<user>", text)

    def learn(self, value):
        """Remember the handles and hints of a value that is not written itself, such as a reply of the page."""
        self._learn(value)

    def structure(self, value):
        """A redacted copy of a JSON-like value. Secrets are learned from the whole value before any is replaced."""
        self._learn(value)
        return self._replace(value)

    def _learn(self, value):
        if isinstance(value, dict):
            for key, item in value.items():
                self._learn_entry(key, item)
                self._learn(item)
        elif isinstance(value, (list, tuple)):
            for item in value:
                self._learn(item)

    def _learn_entry(self, key, item):
        if not isinstance(item, str) or item in self._aliases or len(item) < MIN_SECRET:
            return
        if key in HANDLE_KEYS:
            kind = HANDLE_KEYS[key]
            self._counts[kind] = self._counts.get(kind, 0) + 1
            self._aliases[item] = f"{kind}-{self._counts[kind]}"
        elif key in HINT_KEYS:
            self._aliases[item] = "hmac:" + self.identity("hint", item)[:16]

    def _text(self, text):
        for raw in sorted(self._aliases, key=len, reverse=True):
            text = text.replace(raw, self._aliases[raw])
        return self.path(ACCOUNT_SID.sub(lambda found: "sid-hmac:" + self.identity("sid", found[0])[:16], text))

    def _replace(self, value):
        if isinstance(value, dict):
            transfer = "expected_sha256" in value  # its label names a test size, never a device
            return {self._replace(k): self._replace(v) if transfer else self._entry(k, v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [self._replace(item) for item in value]
        return self._text(value) if isinstance(value, str) else value

    def _entry(self, key, item):
        if key in LABEL_KEYS and isinstance(item, str) and item:
            return "hmac:" + self.identity("label", item)[:16]
        return self._replace(item)


def check_work_root(root, home, login):
    """A working folder is written into records, so it must not name the operator."""
    parts = PurePosixPath(str(root).replace("\\", "/"))
    below_home = parts == PurePosixPath(str(home).replace("\\", "/")) or PurePosixPath(str(home).replace("\\", "/")) in parts.parents
    if below_home or (login and login.casefold() in str(root).casefold()):
        raise Refused(f"the work root must be a neutral folder, not below the home folder or named after the login: use --work-root")

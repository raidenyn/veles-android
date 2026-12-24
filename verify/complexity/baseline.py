"""The configuration, the shared record types and the baseline file."""
import hashlib
import json
import re
from typing import List, NamedTuple, Optional

TOOL_ORDER = ("detekt", "biome", "complexipy", "rust-code-analysis")
HEADER = (
    "# Cognitive complexity baseline: the functions above the limit. See docs/cognitive-complexity.md.\n"
    "# Change it only with: python3 -I verify/complexity/cli.py update\n"
)
SETUP_PREFIX = "# setup: "


class InputError(Exception):
    """A usage or environment failure: the check exits 2 with this message."""


Entry = NamedTuple("Entry", [("path", str), ("name", str), ("score", int)])
Baseline = NamedTuple("Baseline", [("setup", str), ("entries", List[Entry])])
Exemption = NamedTuple("Exemption", [("path", str), ("line", int), ("text", str)])
# What a language adapter answers; `scores` holds `ratchet.Score` values, `files` the files it covered.
Result = NamedTuple("Result", [("scores", list), ("exemptions", List[Exemption]), ("files", List[str])])


class Config:
    def __init__(self, data):
        self.limit = data["limit"]
        self.near = data["near"]
        self.time_limit = data["timeLimit"]
        self.rules_version = data["rulesVersion"]
        self.languages = data["extensions"]
        self.excludes = data["excludes"]

    def language(self, path) -> Optional[str]:
        if path.startswith(tuple(self.excludes)):
            return None
        for language, extensions in self.languages.items():
            if path.endswith(tuple(extensions)):
                return language
        return None


def read_json(path):
    try:
        with open(str(path), encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError) as error:
        raise InputError("cannot read {}: {}".format(path, error))


def load_config(folder) -> Config:
    return Config(read_json(folder / "config.json"))


def setup_line(config, tools) -> str:
    scope = json.dumps({"extensions": config.languages, "excludes": config.excludes}, sort_keys=True)
    parts = [
        "limit={}".format(config.limit),
        "rules={}".format(config.rules_version),
        "scope={}".format(hashlib.sha256(scope.encode("utf-8")).hexdigest()[:12]),
    ]
    parts += ["{}={}".format(name, tools[name]["version"]) for name in TOOL_ORDER]
    return " ".join(parts)


def _key(entry):
    return (entry.path, entry.name, -entry.score)


def _row(number, line, limit):
    columns = line.split("\t")
    if len(columns) != 3 or not columns[0] or not columns[1] or not columns[2].isdigit():
        raise InputError("baseline line {}: expected path, name and score: {!r}".format(number, line))
    if int(columns[2]) <= limit:
        raise InputError("baseline line {}: a score of {} is not above the limit".format(number, columns[2]))
    return Entry(columns[0], columns[1], int(columns[2]))


def _written_limit(text, limit):
    """The limit a baseline was written with, which its rows are checked against."""
    match = re.search("^" + re.escape(SETUP_PREFIX) + r"limit=(\d+)\b", text, re.MULTILINE)
    return int(match.group(1)) if match else limit


def parse(text, limit=15) -> Baseline:
    limit = _written_limit(text, limit)
    setup = None
    entries = []  # type: List[Entry]
    for number, line in enumerate(text.split("\n"), 1):
        if line.startswith(SETUP_PREFIX):
            if setup is not None:
                raise InputError("baseline line {}: a second setup line".format(number))
            setup = line[len(SETUP_PREFIX):]
        elif line and not line.startswith("#"):
            entry = _row(number, line, limit)
            if entries and _key(entry) < _key(entries[-1]):
                raise InputError("baseline line {}: wrong order".format(number))
            entries.append(entry)
    if setup is None:
        raise InputError("the baseline has no setup line")
    return Baseline(setup, entries)


def render(setup, entries) -> str:
    rows = ["{}\t{}\t{}\n".format(*entry) for entry in sorted(entries, key=_key)]
    return HEADER + SETUP_PREFIX + setup + "\n" + "".join(rows)

"""Rust scores from rust-code-analysis (design D4 and D5)."""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from baseline import InputError, Result
from ratchet import Score

# Newer syntax the tool's 2023 parser does not know, blanked so positions and branches stay.
_NEWER = (
    re.compile(r'\bunsafe(?=\s+extern\s+"[^"\n]*"\s*\{)'),
    re.compile(r"(?<=[\w'])\.\.(?=\s*(?:=>|\|(?!\|)|if\b))"),
)
_COLOUR = re.compile(r"\x1b\[[0-9;]*m")
_NODE = re.compile(r"^[│├╰─ ]*\{(.*?):\d+\} from \((\d+), (\d+)\) to \((\d+), (\d+)\)", re.MULTILINE)
_PROCESSES = 4


def adjust(text) -> str:
    for pattern in _NEWER:
        text = pattern.sub(lambda match: " " * len(match.group(0)), text)
    return text


def _arguments(folder, files):
    return [a for path in files for a in ("-p", str(folder / path))]


def _call(binary, flags, folder, files, run):
    code, out, err = run([binary] + flags + _arguments(folder, files))
    if code != 0:
        raise InputError("rust-code-analysis failed with exit {}: {}".format(code, err.strip()[-2000:]))
    return out


def _broken(binary, folder, files, run):
    text = _COLOUR.sub("", _call(binary, ["-d", "-j", "1"], folder, files, run))
    nodes = _NODE.findall(text)
    if files and not nodes:
        raise InputError("rust-code-analysis gave no syntax tree for {}".format(", ".join(files)))
    return any(kind == "ERROR" or (a, b) == (c, d) for kind, a, b, c, d in nodes)


def _check_syntax(binary, folder, files, run):
    """The dump does not name its file, so a bad chunk is dumped again one file at a time."""
    chunks = [c for c in (files[i::_PROCESSES] for i in range(_PROCESSES)) if c]
    with ThreadPoolExecutor(max_workers=_PROCESSES) as pool:
        bad = [c for c, is_bad in zip(chunks, pool.map(lambda c: _broken(binary, folder, c, run), chunks)) if is_bad]
    if bad:
        named = [p for chunk in bad for p in chunk if _broken(binary, folder, [p], run)]
        raise InputError("Rust parse errors in {}".format(", ".join(sorted(named or bad[0]))))


def _objects(text):
    decoder, position = json.JSONDecoder(), 0
    while True:
        while position < len(text) and text[position].isspace():
            position += 1
        if position == len(text):
            return
        value, position = decoder.raw_decode(text, position)
        yield value


def _walk(space, prefix, path):
    kind, name = space["kind"], space["name"]
    if name != "<anonymous>" and kind in ("impl", "trait", "function"):
        prefix = prefix + [" ".join(name.split())]
        if kind == "function":
            score = int(space["metrics"]["cognitive"]["sum"])
            yield Score(path, ".".join(prefix), score, space["start_line"])
    for child in space["spaces"]:
        for found in _walk(child, prefix, path):
            yield found


def measure(folder, files, box, run, named):
    folder = Path(folder)
    filled = []
    for path in files:
        target = folder / path
        try:
            text = target.read_bytes().decode("utf-8")
        except UnicodeDecodeError as error:
            raise InputError("{} is not UTF-8: {}".format(path, error))
        target.write_bytes(adjust(text).encode("utf-8"))
        if text.strip():
            filled.append(path)
    scores, covered = [], [path for path in files if path not in filled]
    if filled:
        binary = box.locate("rust-code-analysis")
        _check_syntax(binary, folder, filled, run)
        out = _call(binary, ["-m", "-O", "json"], folder, filled, run)
        for unit in _objects(out):
            path = Path(unit["name"]).relative_to(folder).as_posix()
            covered.append(path)
            for child in unit["spaces"]:
                scores.extend(_walk(child, [], path))
    return Result(scores, [], covered)

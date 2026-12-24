"""TypeScript/JavaScript scores from Biome, named through a GritQL plugin (design D4 to D6)."""
import json
import os
import re
import shutil
from pathlib import Path

from baseline import Exemption, InputError, Result
from ratchet import Score

FOLDER = Path(__file__).resolve().parent
CEILING = 255
_RULE = "lint/complexity/noExcessiveCognitiveComplexity"
_FUNCTIONS = ("function", "anonymous", "constructor", "static", "default")
_LITERALS = ("constructor", "static", "default")
_EXEMPT = re.compile(r"(?://|/\*|\*)\s*biome-ignore(?:-all|-start)?\s+([^\n:]*)")
_EXEMPTED = ("lint", "lint/complexity", _RULE)
# Biome scores no accessor and no static block. In the staged copy both become methods of the same
# length, so positions and branches stay.
_ACCESSOR = re.compile(r"\b(get|set)(?=\s+(?:#?[\w$]+|\[[^\]\n]*\]|\"[^\"\n]*\"|'[^'\n]*')\s*\()")
_STATIC_BLOCK = re.compile(r"\bstatic(?=\s*\{)")
_STATIC_NAME = "_sb_"


def adjust(text) -> str:
    text = _ACCESSOR.sub("   ", text)
    return _STATIC_BLOCK.sub(_STATIC_NAME + "()", text)


def _rewrite(folder, files):
    for path in files:
        target = folder / path
        try:
            text = target.read_bytes().decode("utf-8")
        except UnicodeDecodeError as error:
            raise InputError("{} is not UTF-8: {}".format(path, error))
        target.write_bytes(adjust(text).encode("utf-8"))


def _configs(folder):
    """The plain configuration and the one that adds the name plugin."""
    plain, named = folder / ".biome", folder / ".biome-names"
    for target in (plain, named):
        target.mkdir(exist_ok=True)
    shutil.copy(str(FOLDER / "biome.json"), str(plain / "biome.json"))
    config = json.loads((FOLDER / "biome.json").read_text("utf-8"))
    config["plugins"] = ["./names.grit"]
    (named / "biome.json").write_text(json.dumps(config), "utf-8")
    shutil.copy(str(FOLDER / "names.grit"), str(named / "names.grit"))
    return plain, named


def _lint(folder, config, files, binary, run):
    """Run Biome and return its diagnostics with paths relative to the staging folder."""
    argv = [binary, "lint", "--config-path={}".format(config), "--reporter=json", "--max-diagnostics=none"]
    code, out, err = run(argv + [str(folder / path) for path in files])
    try:
        report = json.loads(out)
        summary = report["summary"]
        covered = summary["changed"] + summary["unchanged"]
        diagnostics = report["diagnostics"]
    except (ValueError, KeyError, TypeError):
        raise InputError("Biome failed with exit {}: {}".format(code, err.strip()[-2000:]))
    if covered != len(files):
        raise InputError("Biome read {} of {} files".format(covered, len(files)))
    for item in diagnostics:
        item["path"] = _relative(folder, item["location"].get("path"))
    return diagnostics


def _relative(folder, path):
    full = Path(os.path.realpath(os.path.join(os.getcwd(), str(path))))
    return full.relative_to(os.path.realpath(str(folder))).as_posix()


def _position(item, edge):
    point = item["location"][edge]
    return point["line"], point["column"]


def _scores(diagnostics):
    """Per file the `(position, score)` of every complexity diagnostic; anything else is a failure."""
    found = {}
    for item in diagnostics:
        category = item.get("category", "")
        if category == _RULE:
            score = int(re.search(r"complexity of (\d+)", item["message"]).group(1))
            found.setdefault(item["path"], []).append((_position(item, "start"), score))
        elif category != "plugin" and not category.startswith("suppressions/"):
            line = item["location"]["start"]["line"]
            raise InputError("{}:{}: {}".format(item["path"], line, item.get("message")))
    return found


def _spans(diagnostics):
    spans = {}
    for item in diagnostics:
        if item.get("category") == "plugin":
            span = (_position(item, "start"), _position(item, "end"), item["message"])
            spans.setdefault(item["path"], []).append(span)
    for found in spans.values():
        found.sort(key=lambda s: (s[0], (-s[1][0], -s[1][1])))
    return spans


def _unquoted(text):
    return " ".join(text.strip().strip("'\"`").split())


def _callee(text):
    """The last identifier of the called expression, past its own argument lists."""
    text = text.rstrip()
    while text.endswith(")"):
        depth = 0
        for index in range(len(text) - 1, -1, -1):
            depth += {")": 1, "(": -1}.get(text[index], 0)
            if depth == 0:
                break
        text = text[:index].rstrip()
    match = re.search(r"([\w$#]+)\s*(?:<[^()]*>)?$", text)
    return match.group(1) if match else "call"


def _call_name(lines, call, callee):
    (line, column), end = call[0], call[1]
    text = "\n".join(lines[line - 1 : end[0]])[column - 1 :]
    title = re.match(r"""\s*(?:<[^()]*>)?\s*\(\s*(['"`])(.*?)\1""", text[len(callee) :], re.S)
    if title:
        return '{}("{}")'.format(_callee(callee), " ".join(title.group(2).split()))
    return "{}(callback)".format(_callee(callee))


def _called_directly(lines, call, position, callee):
    """Whether the function is (part of) what is called, not an argument of the call."""
    (line, column) = call[0]
    offset = sum(len(text) + 1 for text in lines[line - 1 : position[0] - 1]) + position[1] - column
    return offset < len(callee)


def _unnamed_part(lines, previous, position):
    if previous is None:
        return "<anonymous>"
    kind, _, text = previous[2].partition(" ")
    if kind == "binding":
        return _unquoted(text)
    if kind == "call" and not _called_directly(lines, previous, position, text):
        return _call_name(lines, previous, text)
    return "<anonymous>"


def _part(lines, chain, index):
    kind, _, text = chain[index][2].partition(" ")
    if kind in ("class", "namespace", "function") and text:
        return "static" if text == _STATIC_NAME else _unquoted(text)
    if kind in _LITERALS:
        return kind
    if kind in ("anonymous", "class"):
        return _unnamed_part(lines, chain[index - 1] if index else None, chain[index][0])
    return None


def _name(lines, spans, position, path):
    chain = [s for s in spans if s[0] <= position < s[1]]
    while chain and chain[-1][2].split(" ")[0] not in _FUNCTIONS:
        chain.pop()
    if not chain:
        raise InputError("{}:{}: a function with no name span".format(path, position[0]))
    parts = [_part(lines, chain, index) for index in range(len(chain))]
    return ".".join(p for p in parts if p is not None)


def _twins(path, files):
    tree, _, rest = path.partition("/")
    if tree not in ("head", "base"):
        return [path]
    return [name for name in ("head/" + rest, "base/" + rest) if name in files]


def _wanting_names(files, scores, named, limit):
    wanted = set()
    for path in files:
        if path in named or any(score > limit for _, score in scores.get(path, [])):
            wanted.update(_twins(path, files))
    return sorted(wanted)


def _exemptions(folder, path):
    lines = (folder / path).read_text("utf-8", "replace").split("\n")
    for number, line in enumerate(lines, 1):
        for match in _EXEMPT.finditer(line):
            if set(match.group(1).split()) & set(_EXEMPTED):
                yield Exemption(path, number, line.strip())


def measure(folder, files, box, run, named, limit=15):
    folder = Path(folder)
    _rewrite(folder, files)
    plain, naming = _configs(folder)
    binary = box.locate("biome")
    found = _scores(_lint(folder, plain, files, binary, run))
    wanted = _wanting_names(files, found, named, limit)
    spans = _spans(_lint(folder, naming, wanted, binary, run)) if wanted else {}
    scores = []
    for path, items in found.items():
        lines = (folder / path).read_text("utf-8", "replace").split("\n") if path in wanted else []
        for position, score in items:
            if path in wanted:
                name = _name(lines, spans.get(path, []), position, path)
            else:
                name = "<unnamed:{}:{}>".format(*position)
            scores.append(Score(path, name, score, position[0]))
    exemptions = [e for path in files for e in _exemptions(folder, path)]
    return Result(scores, exemptions, list(files))

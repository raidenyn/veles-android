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
# Any mention counts: Biome reads more comment forms than a pattern for comments would catch.
_IGNORE = "biome-ignore"
_EXEMPT = re.compile(_IGNORE + r"(?:-all|-start)?\s+([^\n:]*)")
_EXEMPTED = ("lint", "lint/complexity", _RULE)
# Biome scores no accessor and no static block. In the staged copy both become methods at the nodes
# Biome itself reports, with the same length, so positions and branches stay.
_MAY_HOLD = re.compile(r"\b(?:get|set|static)\b")
_SKIPPED = re.compile(r'''"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|/\*.*?\*/|//[^\n]*''', re.S)
_STATIC_NAME = "_sb_"


def _offset(starts, point):
    return starts[point[0] - 1] + point[1] - 1


def _keyword(head, word):
    """Where the last `word` of `head` begins, strings and comments aside."""
    code = _SKIPPED.sub(lambda match: " " * len(match.group()), head)
    found = list(re.finditer(r"\b{}\b".format(word), code))
    return found[-1].start() if found else None


def _own_names(starts, spans):
    """The name offset of every accessor: a name belongs to the innermost accessor around it."""
    names = {}
    nodes = [(_offset(starts, s), _offset(starts, e)) for s, e, kind in spans if kind in ("get", "set")]
    for start, _, kind in spans:
        if kind == "name":
            name = _offset(starts, start)
            names[max(begin for begin, end in nodes if begin <= name < end)] = name
    return names


def _edits(text, spans, path):
    """`(offset, length, replacement)` per accessor and static block of one file."""
    starts = [0] + [match.end() for match in re.finditer("\n", text)]
    names = _own_names(starts, spans)
    for start, _, kind in spans:
        begin = _offset(starts, start)
        if kind == "static":
            yield begin, len(kind), _STATIC_NAME + "()"
        elif kind != "name":
            found = _keyword(text[begin : names[begin]], kind) if begin in names else None
            if found is None:
                raise InputError("{}:{}: no `{}` keyword found".format(path, start[0], kind))
            yield begin + found, len(kind), " " * len(kind)


def adjust(text, spans, path="") -> str:
    for offset, length, replacement in sorted(_edits(text, spans, path), reverse=True):
        text = text[:offset] + replacement + text[offset + length :]
    return text


def _exemptions(path, text):
    for number, line in enumerate(text.split("\n"), 1):
        for match in _EXEMPT.finditer(line):
            words = match.group(1).replace("(", "/").replace(")", " ").split()
            if set(words) & set(_EXEMPTED):
                yield Exemption(path, number, line.strip())


def _read(folder, path):
    try:
        return (folder / path).read_bytes().decode("utf-8")
    except UnicodeDecodeError as error:
        raise InputError("{} is not UTF-8: {}".format(path, error))


def _neutralize(folder, files):
    """Switch every suppression off in the staged copy and return what the files said."""
    exemptions = []
    for path in files:
        text = _read(folder, path)
        exemptions.extend(_exemptions(path, text))
        if _IGNORE in text:
            (folder / path).write_bytes(text.replace(_IGNORE, "biome_ignore").encode("utf-8"))
    return exemptions


def _rewrite(folder, files, binary, run):
    wanted = [path for path in files if _MAY_HOLD.search(_read(folder, path))]
    if not wanted:
        return
    config = _config(folder, ".biome-accessors", "accessors.grit")
    diagnostics = _lint(folder, config, wanted, binary, run)
    _scores(diagnostics)
    found = _spans(diagnostics)
    for path, spans in found.items():
        (folder / path).write_bytes(adjust(_read(folder, path), spans, path).encode("utf-8"))
    if found:
        _require_rewritten(_spans(_lint(folder, config, sorted(found), binary, run)))


def _require_rewritten(left):
    """An accessor Biome still reports would have no score."""
    for path, spans in sorted(left.items()):
        line = spans[0][0][0]
        raise InputError("{}:{}: an accessor or static block could not be rewritten".format(path, line))


def _config(folder, name, plugin=None):
    """A configuration folder, with a GritQL plugin when one is named."""
    target = folder / name
    target.mkdir(exist_ok=True)
    config = json.loads((FOLDER / "biome.json").read_text("utf-8"))
    if plugin:
        config["plugins"] = ["./" + plugin]
        shutil.copy(str(FOLDER / plugin), str(target / plugin))
    (target / "biome.json").write_text(json.dumps(config), "utf-8")
    return target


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
    title = re.match(r"""\s*(?:<[^()]*>)?\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1""", text[len(callee) :], re.S)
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


def measure(folder, files, box, run, named, limit=15):
    folder = Path(folder)
    binary = box.locate("biome")
    exemptions = _neutralize(folder, files)
    _rewrite(folder, files, binary, run)
    plain = _config(folder, ".biome")
    found = _scores(_lint(folder, plain, files, binary, run))
    wanted = _wanting_names(files, found, named, limit)
    spans = {}
    if wanted:
        naming = _config(folder, ".biome-names", "names.grit")
        spans = _spans(_lint(folder, naming, wanted, binary, run))
    scores = []
    for path, items in found.items():
        lines = (folder / path).read_text("utf-8", "replace").split("\n") if path in wanted else []
        for position, score in items:
            if path in wanted:
                name = _name(lines, spans.get(path, []), position, path)
            else:
                name = "<unnamed:{}:{}>".format(*position)
            scores.append(Score(path, name, score, position[0]))
    return Result(scores, exemptions, list(files))

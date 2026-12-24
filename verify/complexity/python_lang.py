"""Python scores from the pinned complexipy wheel, in a child process so the deadline applies."""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from baseline import Exemption, InputError, Result  # noqa: E402
from ratchet import Score  # noqa: E402


def _score_files(wheel, listing):
    """The child: print one JSON object for the files named in `listing`."""
    sys.path.insert(0, wheel)
    import complexipy

    folder, files = json.loads(Path(listing).read_text("utf-8"))
    answer = {"scores": [], "exemptions": [], "files": [], "error": None}
    for path in files:
        try:
            result = complexipy.file_complexity(str(Path(folder) / path), no_ignore=True, with_plans=False)
        except ValueError as error:
            answer["error"] = "{}: {}".format(path, error)
            break
        answer["files"].append(path)
        for function in result.functions:
            name = function.name.replace("::", ".")
            answer["scores"].append([path, name, function.complexity, function.line_start])
    answer["exemptions"] = _ignored(complexipy, folder, files)
    print(json.dumps(answer))


def _ignored(complexipy, folder, files):
    absolute = [str(Path(folder) / path) for path in files]
    found, _ = complexipy.collect_all_ignored_locations(absolute, [], folder)
    return [[_relative(folder, item.path), item.line, item.comment] for item in found]


def _relative(folder, path):
    full = Path(folder, path).resolve()
    return full.relative_to(Path(folder).resolve()).as_posix()


def measure(folder, files, box, run, named):
    wheel = box.locate("complexipy")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".json") as listing:
        json.dump([str(folder), list(files)], listing)
        listing.flush()
        code, out, err = run([sys.executable, "-I", str(Path(__file__).resolve()), wheel, listing.name])
    if code != 0:
        raise InputError("complexipy failed with exit {}: {}".format(code, err.strip()[-2000:]))
    answer = json.loads(out)
    if answer["error"]:
        raise InputError("Python parse error in {}".format(answer["error"]))
    return Result(
        [Score(*row) for row in answer["scores"]],
        [Exemption(*row) for row in answer["exemptions"]],
        answer["files"],
    )


if __name__ == "__main__":
    _score_files(*sys.argv[1:])

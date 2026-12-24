"""The comparison of old and new scores (design D8 and D9). Pure functions."""
from typing import List, NamedTuple, Optional

from baseline import Entry

Score = NamedTuple("Score", [("path", str), ("name", str), ("score", int), ("line", int)])
Finding = NamedTuple(
    "Finding",
    [
        ("kind", str),
        ("path", str),
        ("name", str),
        ("score", int),
        ("reference", Optional[int]),
        ("line", Optional[int]),
    ],
)


def last_name(name) -> str:
    """The part a moved function keeps; an unnamed callback keeps its whole name."""
    if name.endswith((")", ">")):
        return name
    return name.rsplit(".", 1)[-1]


def _grouped(items):
    groups = {}
    for item in items:
        groups.setdefault((item.path, item.name), []).append(item)
    return groups


def _pair(old, new):
    """Pair a group: equal scores first, then the rest from high to low."""
    left = sorted(new, key=lambda item: -item.score)
    pairs, unmatched = [], []
    for score in sorted((entry.score for entry in old), reverse=True):
        for index, item in enumerate(left):
            if item.score == score:
                pairs.append((score, left.pop(index)))
                break
        else:
            unmatched.append(score)
    for index in range(max(len(unmatched), len(left))):
        before = unmatched[index] if index < len(unmatched) else None
        after = left[index] if index < len(left) else None
        pairs.append((before, after))
    return pairs


def _pairs(old, new):
    before, after = _grouped(old), _grouped(new)
    for key in sorted(set(before) | set(after)):
        for score, item in _pair(before.get(key, []), after.get(key, [])):
            yield key, score, item


class _File:
    def __init__(self):
        self.added = []  # measured scores with no old partner
        self.freed = []  # (name, old score, freed amount, gone)

    def allowed(self):
        """Rename or split inside this file."""
        if sum(item.score for item in self.added) > sum(amount for _, _, amount, _ in self.freed):
            return False
        highest = max((old for _, old, _, _ in self.freed), default=0)
        gone = [old for _, old, _, is_gone in self.freed if is_gone]
        for item in self.added:
            if item.score < highest:
                continue
            if item.score not in gone:
                return False
            gone.remove(item.score)
        return True


def _move_source(files, target, item):
    """The smallest sufficient gone entry of another file with the same last name."""
    wanted = last_name(item.name)
    candidates = [
        (old, path, index)
        for path, other in files.items()
        if path != target
        for index, (name, old, _, gone) in enumerate(other.freed)
        if gone and old >= item.score and last_name(name) == wanted
    ]
    return min(candidates) if candidates else None


def _take_moves(files, path):
    state = files[path]
    moved = False
    for item in sorted(state.added, key=lambda score: -score.score):
        source = _move_source(files, path, item)
        if source is not None:
            _, origin, index = source
            del files[origin].freed[index]
            state.added.remove(item)
            moved = True
    return moved


def _assign_moves(files):
    changed = True
    while changed:
        changed = False
        for path in sorted(files):
            if not files[path].allowed():
                changed = _take_moves(files, path) or changed


def transition(old, scores, limit) -> List[Finding]:
    """Findings for complexity that did not just shrink or move."""
    findings, files = [], {}
    for (path, name), before, item in _pairs(old, scores):
        state = files.setdefault(path, _File())
        after = 0 if item is None else item.score
        if before is None:
            if after > limit:
                state.added.append(item)
        elif after > before:
            findings.append(Finding("worse", path, name, after, before, item.line))
        elif after < before:
            state.freed.append((name, before, before - after, item is None))
    _assign_moves(files)
    for state in files.values():
        if not state.allowed():
            findings += [Finding("new", s.path, s.name, s.score, limit, s.line) for s in state.added]
    return _ordered(findings)


def difference(own, scores, limit) -> List[Finding]:
    """Findings where the own baseline does not say what was measured."""
    findings = []
    for (path, name), listed, item in _pairs(own, scores):
        score = 0 if item is None else item.score
        line = None if item is None else item.line
        if listed is None:
            if score > limit:
                findings.append(Finding("stale", path, name, score, None, line))
        elif score != listed:
            kind = "worse" if score > listed else "stale"
            findings.append(Finding(kind, path, name, score, listed, line))
    return _ordered(findings)


def _ordered(findings):
    return sorted(findings, key=lambda f: (f.path, f.name, f.score))


def _without_base(found, limit):
    if found.kind == "stale" and found.reference is None:
        return found._replace(kind="new", reference=limit)
    return found


def _ceiling_findings(scores, ceiling):
    for item in scores:
        top = ceiling(item.path) if ceiling else None
        if top is not None and item.score >= top:
            yield Finding("ceiling", item.path, item.name, item.score, None, item.line)


def judge(base, own, scores, limit, ceiling=None) -> List[Finding]:
    """One finding per function: too high to compare, then against the base, then the own file."""
    found = list(_ceiling_findings(scores, ceiling))
    if base is not None:
        found += transition(base, scores, limit)
    if own is not None:
        listed = difference(own, scores, limit)
        if base is None:
            listed = [_without_base(f, limit) for f in listed]
        found += listed
    unique = {}
    for finding in found:
        unique.setdefault((finding.path, finding.name, finding.score), finding)
    return _ordered(unique.values())


def entries_above(scores, limit) -> List[Entry]:
    return [Entry(s.path, s.name, s.score) for s in scores if s.score > limit]

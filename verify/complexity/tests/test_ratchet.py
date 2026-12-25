import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import ratchet  # noqa: E402
from baseline import Entry  # noqa: E402
from ratchet import Score  # noqa: E402


def entries(groups):
    return [Entry(path, name, score) for (path, name), scores in groups.items() for score in scores]


def scores(groups):
    return [Score(path, name, score, 1) for (path, name), values in groups.items() for score in values]


def T(old, new):
    found = ratchet.transition(entries(old), scores(new), 15)
    return [(f.kind, f.path, f.name, f.score, f.reference) for f in found]


def A(**functions):
    return {("a.kt", name): [value] for name, value in functions.items()}


def B(**functions):
    return {("b.kt", name): [value] for name, value in functions.items()}


class TransitionTest(unittest.TestCase):
    def assertNew(self, found, *names):
        self.assertEqual(sorted((f[0], f[2]) for f in found), sorted(("new", n) for n in names))

    def test_equal(self):
        self.assertEqual(T(A(f=40), A(f=40)), [])

    def test_worse(self):
        self.assertEqual(T(A(f=25), A(f=26)), [("worse", "a.kt", "f", 26, 25)])

    def test_new_16_and_15(self):
        self.assertEqual(T({}, A(g=16)), [("new", "a.kt", "g", 16, 15)])
        self.assertEqual(T({}, A(g=15)), [])

    def test_split(self):
        self.assertEqual(T(A(f=247), A(g=120, h=100)), [])

    def test_split_keeps_original(self):
        self.assertEqual(T(A(f=40), A(f=20, g=20)), [])

    def test_split_adds_complexity(self):
        self.assertNew(T(A(f=40), A(f=14, g=30)), "g")

    def test_split_piece_too_high(self):
        self.assertNew(T(A(f=20, h=20), A(g=30)), "g")

    def test_rename(self):
        self.assertEqual(T(A(f=40), A(g=40)), [])

    def test_rename_two(self):
        self.assertEqual(T(A(f=40, h=30), A(x=40, y=30)), [])

    def test_equal_needs_a_gone_entry(self):
        self.assertEqual(T(A(f=40, h=60), A(f=40, h=16, g=40)), [])

    def test_equal_to_lowered_only(self):
        self.assertNew(T(A(f=40), A(f=16, g=40)), "g")

    def test_move(self):
        old = {("a.kt", "SessionHost.handleStep"): [40]}
        new = {("b.kt", "StepHandler.handleStep"): [40]}
        self.assertEqual(T(old, new), [])

    def test_move_other_name(self):
        self.assertNew(T(A(f=40), B(g=40)), "g")

    def test_move_higher(self):
        self.assertNew(T(A(f=40), B(f=41)), "f")

    def test_move_needs_gone(self):
        self.assertEqual(T(A(f=40), {**A(f=16), **B(f=24)}), [("new", "b.kt", "f", 24, 15)])

    def test_move_source_serves_once(self):
        new = {**B(f=40), ("c.kt", "f"): [40]}
        self.assertEqual(len(T(A(f=40), new)), 1)

    def test_moved_score_is_not_freed_again(self):
        self.assertNew(T(A(f=40), {**B(f=40), **A(g=30)}), "g")

    def test_callback_moves_by_whole_name(self):
        old = {("a.ts", "x.forEach(callback)"): [20]}
        self.assertNew(T(old, {("b.ts", "y.forEach(callback)"): [20]}), "y.forEach(callback)")

    def test_group_pairs_high_to_high(self):
        key = ("a.kt", "f")
        self.assertEqual(T({key: [40, 20]}, {key: [40, 21]}), [("worse", "a.kt", "f", 21, 20)])

    def test_group_small_overload_counts(self):
        self.assertNew(T(A(f=40), A(f=12, g=30)), "g")

    def test_move_chain(self):
        old = {**A(f=40), ("c.kt", "m"): [30]}
        self.assertEqual(T(old, {**B(f=40), **A(m=30)}), [])

    def test_rename_in_group(self):
        key = ("a.kt", "f")
        self.assertEqual(T({key: [40, 20]}, {key: [20], ("a.kt", "g"): [40]}), [])

    def test_file_rename(self):
        self.assertEqual(T(A(f=40, g=20), B(f=40, g=20)), [])


def kinds(base, own, measured, **options):
    found = ratchet.judge(
        None if base is None else entries(base),
        None if own is None else entries(own),
        scores(measured),
        15,
        **options
    )
    return [(f.kind, f.name, f.score, f.reference) for f in found]


class JudgeTest(unittest.TestCase):
    def test_entry_raised_by_hand(self):
        self.assertEqual(kinds(A(f=25), A(f=30), A(f=25)), [("stale", "f", 25, 30)])

    def test_code_and_entry_raised(self):
        self.assertEqual(kinds(A(f=25), A(f=30), A(f=30)), [("worse", "f", 30, 25)])

    def test_entry_deleted_by_hand(self):
        self.assertEqual(kinds(A(f=25), {}, A(f=25)), [("stale", "f", 25, None)])

    def test_lowered_then_raised(self):
        self.assertEqual(kinds(A(f=40), A(f=30), A(f=35)), [("worse", "f", 35, 30)])

    def test_improvement(self):
        self.assertEqual(kinds(A(f=40), A(f=40), A(f=30)), [("stale", "f", 30, 40)])

    def test_gone(self):
        self.assertEqual(kinds(A(f=40), A(f=40), {}), [("stale", "f", 0, 40)])

    def test_no_base_and_matching_own(self):
        self.assertEqual(kinds(None, A(f=40), A(f=40)), [])

    def test_no_base_unlisted_is_new(self):
        self.assertEqual(kinds(None, {}, A(f=40)), [("new", "f", 40, 15)])

    def test_no_own_judges_only_the_base(self):
        self.assertEqual(kinds(A(f=40), None, A(f=40)), [])

    def test_one_finding_per_function(self):
        self.assertEqual(kinds({}, {}, A(f=40)), [("new", "f", 40, 15)])

    def test_ceiling(self):
        found = kinds(A(f=40), A(f=255), {("a.kt", "f"): [255]}, ceiling=lambda path: 255)
        self.assertEqual(found, [("ceiling", "f", 255, None)])

    def test_entries_above(self):
        self.assertEqual(ratchet.entries_above(scores(A(f=16, g=15)), 15), [Entry("a.kt", "f", 16)])


if __name__ == "__main__":
    unittest.main()

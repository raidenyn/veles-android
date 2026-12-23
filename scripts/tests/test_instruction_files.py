"""veles's instruction-file rules: the harness lint judged against the real `.agents/harness.json`.

The fixture is a small repository built from the settings, not a copy of this one: an edit of an
`AGENTS.md` does not select this suite, so it must not depend on one.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HARNESS = os.path.join(REPO, ".agents", "harness")
CLI = os.path.join(HARNESS, "instruction-files", "cli.mjs")
with open(os.path.join(REPO, ".agents", "harness.json"), encoding="utf-8") as _handle:
    SETTINGS = json.load(_handle)["instruction-files"]

RULES = ".agents/rules/"
ROOT = "AGENTS.md"
RUST = "rust/AGENTS.md"
NODE_RULE = "---\ntrigger: glob\nglobs: [%s]\npaths: [%s]\n---\n\ntext\n"
ALWAYS_ON = "---\ntrigger: always_on\n---\n\ntext\n"


def node_rule(globs='"rust/**"', paths=None):
    return NODE_RULE % (globs, globs if paths is None else paths)


def clean_files():
    """{path: text} of a repository the lint accepts."""
    rules = SETTINGS["rules"]
    root = ["# fixture", ""] + ["- `%s/` — node" % path for path in SETTINGS["nodes"]["paths"]]
    root += ["", "Always on: " + ", ".join("`%s%s`" % (RULES, name) for name in rules["alwaysOn"])]
    files = {ROOT: "\n".join(root + SETTINGS["root"]["lines"]) + "\n"}
    for path in SETTINGS["nodes"]["paths"]:
        files[path + "/AGENTS.md"] = "\n".join(["# node", ""] + SETTINGS["nodes"]["lines"]) + "\n"
    files[RUST] += "- `%srust-demo.md`\n" % RULES
    files[RULES + "rust-demo.md"] = node_rule()
    for name in rules["alwaysOn"]:
        files[RULES + name] = ALWAYS_ON
    for target in rules["moved"].values():
        files[target] = "moved\n"
    files[".agents/skills/demo/SKILL.md"] = "# demo\n"
    files[".agents/skills/.openspec-target"] = "x\n"
    return files


LINKS = {".claude/rules": "../.agents/rules", ".claude/skills/demo": "../../.agents/skills/demo"}


# -- edits: each takes (files, links) and changes them -------------------------------------------

def put(path, text):
    return lambda files, links: files.__setitem__(path, text)


def add(path, text):
    return lambda files, links: files.__setitem__(path, files[path] + text)


def swap(path, old, new):
    def edit(files, links):
        assert old in files[path], (path, old)
        files[path] = files[path].replace(old, new, 1)
    return edit


def drop(path):
    return lambda files, links: files.pop(path)


def link(path, target):
    return lambda files, links: links.__setitem__(path, target)


def unlink(path):
    return lambda files, links: links.pop(path)


def both(*edits):
    def edit(files, links):
        for one in edits:
            one(files, links)
    return edit


def lines_to(path, total):
    """Pad ``path`` to exactly ``total`` lines."""
    def edit(files, links):
        files[path] += "x\n" * (total - len(files[path].splitlines()))
    return edit


def bytes_to(path, total):
    """Pad ``path`` to exactly ``total`` bytes."""
    def edit(files, links):
        files[path] += "x" * (total - len(files[path].encode("utf-8")))
    return edit


def demo(text):
    return put(RULES + "rust-demo.md", text)


NODE = RULES + "rust-demo.md"
KEYS = RULES + "repo-signing-keys.md"
MOVED = "repo-real-device-testing.md"
NOTICE_ROOT = SETTINGS["root"]["lines"][0]
NOTICE_NESTED = SETTINGS["nodes"]["lines"][0]

# (case, edit, path the finding must name)
VIOLATIONS = (
    ("nested CLAUDE.md", put("android/CLAUDE.md", "x"), "android/CLAUDE.md"),
    ("root CLAUDE.md", put("CLAUDE.md", "x"), "CLAUDE.md"),
    ("CLAUDE.local.md", put("rust/CLAUDE.local.md", "x"), "rust/CLAUDE.local.md"),
    (".claude/CLAUDE.md", put(".claude/CLAUDE.md", "x"), ".claude/CLAUDE.md"),
    ("CONTRIBUTION.md", put("docs/CONTRIBUTION.md", "x"), "docs/CONTRIBUTION.md"),
    (".opencode", put(".opencode/a", "x"), ".opencode/a"),
    (".claude/commands", put(".claude/commands/a.md", "x"), ".claude/commands/a.md"),
    ("root at 41 lines", lines_to(ROOT, 41), ROOT),
    ("nested at 41 lines", lines_to(RUST, 41), RUST),
    ("root missing", drop(ROOT), ROOT),
    ("root notice", swap(ROOT, NOTICE_ROOT, "x"), ROOT),
    ("nested notice", swap(RUST, NOTICE_NESTED, "x"), RUST),
    ("nested notice in the middle of a line", swap(RUST, NOTICE_NESTED, "x " + NOTICE_NESTED), RUST),
    ("no Rules section", swap(RUST, "## Rules", "## Rulez"), RUST),
    ("missing node file", drop("verify/AGENTS.md"), "verify/AGENTS.md"),
    ("unlisted nested file", put("site/AGENTS.md", "\n".join(SETTINGS["nodes"]["lines"])), "site/AGENTS.md"),
    ("map line dropped", swap(ROOT, "- `rust/` — node\n", ""), RUST),
    ("map names a missing file", swap(ROOT, "- `rust/` — node\n", "- `rust/` — node\n- `gone/` — node\n"),
     "gone/AGENTS.md"),
    ("rule in a subdirectory", put(RULES + "a/rust-x.md", node_rule()), RULES + "a/rust-x.md"),
    ("rule not Markdown", put(RULES + "rust-x.txt", "x"), RULES + "rust-x.txt"),
    ("rule with an unknown scope", put(RULES + "foo-x.md", node_rule()), RULES + "foo-x.md"),
    ("rule with a hooked-only scope", put(RULES + "superspec-x.md", node_rule()), RULES + "superspec-x.md"),
    ("rule without a topic", put(RULES + "rust-.md", node_rule()), RULES + "rust-.md"),
    ("unknown key", demo(node_rule().replace("trigger", "keywords: a\ntrigger")), NODE),
    ("duplicate key", demo(node_rule().replace("trigger: glob", "trigger: glob\ntrigger: glob")), NODE),
    ("empty lists", demo(node_rule("")), NODE),
    ("no frontmatter", demo("x\n"), NODE),
    ("tab in frontmatter", demo("---\ntrigger:\tglob\n---\n"), NODE),
    ("anchor", demo(node_rule().replace("glob\n", "&a glob\n", 1)), NODE),
    ("alias", demo(node_rule().replace("glob\n", "*a\n", 1)), NODE),
    ("double-quoted scalar", demo(node_rule().replace("glob\n", '"glob"\n', 1)), NODE),
    ("single-quoted scalar", demo(node_rule().replace("glob\n", "'glob'\n", 1)), NODE),
    ("colon in a value", demo(node_rule().replace("glob\n", "glob: x\n", 1)), NODE),
    ("nested map", demo(node_rule().replace("trigger: glob\n", "trigger:\n  glob: x\n")), NODE),
    ("unquoted flow item", demo(node_rule("rust/**")), NODE),
    ("unquoted block item", demo("---\ntrigger: glob\nglobs:\n  - rust/**\npaths:\n  - rust/**\n---\n"), NODE),
    ("invalid flow escape", demo(node_rule('"rust/\\q"')), NODE),
    ("invalid block escape",
     demo('---\ntrigger: glob\nglobs:\n  - "rust/\\q"\npaths:\n  - "rust/\\q"\n---\n'), NODE),
    ("empty block list", demo('---\ntrigger: glob\nglobs:\npaths:\n  - "rust/**"\n---\n'), NODE),
    ("no closing delimiter", demo(node_rule().replace("]\n---\n", "]\n")), NODE),
    ("globs and paths differ", demo(node_rule(paths='"rust/a/**"')), NODE),
    ("pattern outside the scope", demo(node_rule('"android/**"')), NODE),
    ("one of two patterns outside", demo(node_rule('"rust/**", "android/**"')), NODE),
    ("brace expansion", demo(node_rule('"rust/{a,b}"')), NODE),
    ("parent traversal", demo(node_rule('"rust/../a"')), NODE),
    ("scalar globs", demo("---\ntrigger: glob\nglobs: rust/x\npaths: rust/x\n---\n"), NODE),
    ("scalar paths", demo('---\ntrigger: glob\nglobs: ["rust/**"]\npaths: rust/x\n---\n'), NODE),
    ("node rule always on", demo(ALWAYS_ON), NODE),
    ("rule not listed", swap(RUST, NODE, "x"), NODE),
    ("listed under a longer name only", swap(RUST, NODE, NODE + ".bak"), NODE),
    ("listed rule missing", drop(NODE), NODE),
    ("node rule at 24,001 bytes", bytes_to(NODE, 24001), NODE),
    ("repo rule at 4,097 bytes", bytes_to(KEYS, 4097), KEYS),
    ("repo rule at 24,001 bytes", bytes_to(KEYS, 24001), KEYS),
    ("repo rule with globs", put(KEYS, ALWAYS_ON.replace("---\n\n", 'globs: ["a"]\n---\n\n')), KEYS),
    ("repo rule not always on", put(KEYS, node_rule('"**"')), KEYS),
    ("fourth always-on rule", both(put(RULES + "repo-x.md", ALWAYS_ON), add(ROOT, "`%srepo-x.md`\n" % RULES)),
     RULES + "repo-x.md"),
    ("always-on rule missing", drop(KEYS), KEYS),
    ("always-on rule not listed", swap(ROOT, KEYS, "x"), None),
    ("moved rule left behind", put(RULES + MOVED, ALWAYS_ON), RULES + MOVED),
    ("moved rule still listed", add(ROOT, "`%s%s`\n" % (RULES, MOVED)), None),
    ("moved rule's target gone", drop(".agents/hooked-rules/" + MOVED), ".agents/hooked-rules/" + MOVED),
    ("rules link missing", unlink(".claude/rules"), ".claude/rules"),
    ("rules link wrong", link(".claude/rules", "../.agents"), ".claude/rules"),
    ("rules link is a file", both(unlink(".claude/rules"), put(".claude/rules", "../.agents/rules")),
     ".claude/rules"),
    ("skill without a link", unlink(".claude/skills/demo"), ".claude/skills/demo"),
    ("skill link wrong", link(".claude/skills/demo", "../../.agents/skills/x"), ".claude/skills/demo"),
    ("skill link is a file", both(unlink(".claude/skills/demo"), put(".claude/skills/demo", "x")),
     ".claude/skills/demo"),
    ("orphan skill link", link(".claude/skills/gone", "../../.agents/skills/gone"), ".claude/skills/gone"),
    ("marker folder in .claude/skills", put(".claude/skills/x/.openspec-target", "x"), ".claude/skills/x"),
)
# Findings whose count the specs pin to one.
SINGLE = ("root at 41 lines", "nested at 41 lines", "node rule at 24,001 bytes", "repo rule at 4,097 bytes",
          "repo rule at 24,001 bytes")

ACCEPTED = (
    ("clean", both()),
    ("root at 40 lines", lines_to(ROOT, 40)),
    ("nested at 40 lines", lines_to(RUST, 40)),
    ("node rule at 24,000 bytes", bytes_to(NODE, 24000)),
    ("repo rule at 4,096 bytes", bytes_to(KEYS, 4096)),
    ("block lists", demo('---\ntrigger: glob\nglobs:\n  - "rust/**"\npaths:\n  - "rust/**"\n---\n')),
    ("escaped quote", demo(node_rule('"rust/\\"a"'))),
    ("two patterns inside the scope", demo(node_rule('"rust/a/**", "rust/b/**"'))),
    ("byte order mark", demo("\ufeff" + node_rule())),
    ("CRLF", both(*[(lambda path: lambda files, links: files.__setitem__(
        path, files[path].replace("\n", "\r\n")))(path) for path in (ROOT, RUST, NODE)])),
    ("rule of a nested node", both(
        put(RULES + "host-x.md", node_rule('"native-bridge/host/**"')),
        add("native-bridge/host/AGENTS.md", "- `%shost-x.md`\n" % RULES))),
    ("rule for two sibling nodes", both(
        put(RULES + "native-bridge-x.md",
            node_rule('"native-bridge/installer/macos/**", "native-bridge/host/**"')),
        add("native-bridge/AGENTS.md", "- `%snative-bridge-x.md`\n" % RULES))),
    ("ignored CLAUDE.md", both(put(".gitignore", "build/\n"), put("build/CLAUDE.md", "x"))),
)


class InstructionFilesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="veles-instruction-files-")
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)
        cls.env = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        # Set by git for a hook, an alias or `rebase --exec`: the fixture's `git add` would then
        # write the index of the repository the suite is run from.
        for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"):
            cls.env.pop(name, None)

    def lint(self, number, edit, track=True, untracked=()):
        """(exit code, output lines) of the lint on the clean fixture after ``edit``."""
        files, links = clean_files(), dict(LINKS)
        edit(files, links)
        root = os.path.join(self.tmp, "%s-%d" % (self.id().rsplit(".", 1)[-1], number))
        for path, text in files.items():
            full = os.path.join(root, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as handle:
                handle.write(text.encode("utf-8"))
        for path, target in links.items():
            full = os.path.join(root, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            os.symlink(target, full)
        with open(os.path.join(root, ".agents", "harness.json"), "w", encoding="utf-8") as handle:
            json.dump({"instruction-files": SETTINGS}, handle)
        self.run_in(root, "git", "init", "-q")
        if track:
            self.run_in(root, "git", "add", "-A")
        if untracked:
            self.run_in(root, "git", "rm", "-r", "-q", "--cached", "--", *untracked)
        result = subprocess.run(["node", CLI, "lint", "--repo", root], cwd=root, env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                universal_newlines=True)
        return result.returncode, result.stdout.strip().splitlines()

    def run_in(self, root, *argv):
        subprocess.run(argv, cwd=root, env=self.env, check=True, stdout=subprocess.PIPE)

    def lint_all(self, edits):
        """Lint each edit a few at a time: every case starts git and Node processes."""
        with ThreadPoolExecutor(4) as pool:
            return list(pool.map(lambda pair: self.lint(*pair), enumerate(edits)))

    def test_accepted(self):
        for (case, _), (code, output) in zip(ACCEPTED, self.lint_all([edit for _, edit in ACCEPTED])):
            with self.subTest(case=case):
                self.assertEqual(code, 0, output)

    def test_violations(self):
        results = self.lint_all([edit for _, edit, _ in VIOLATIONS])
        for (case, _, path), (code, output) in zip(VIOLATIONS, results):
            with self.subTest(case=case):
                errors = [line for line in output if line.startswith("error ")]
                self.assertEqual(code, 1, output)
                expected = "error %s:" % (path or ROOT)
                self.assertTrue(any(line.startswith(expected) for line in errors), output)
                if case in SINGLE:
                    self.assertEqual(len(errors), 1, output)

    def test_untracked_files_are_seen(self):
        code, output = self.lint(0, put("android/CLAUDE.md", "x"), track=False)
        self.assertEqual(code, 1)
        self.assertTrue(any("android/CLAUDE.md" in line for line in output), output)

    def test_untracked_skill_with_its_link_is_accepted(self):
        new = both(put(".agents/skills/local/SKILL.md", "# local\n"),
                   link(".claude/skills/local", "../../.agents/skills/local"))
        code, output = self.lint(0, new, untracked=(".agents/skills/local", ".claude/skills/local"))
        self.assertEqual(code, 0, output)
        code, output = self.lint(1, both(new, unlink(".claude/skills/local")),
                                 untracked=(".agents/skills/local",))
        self.assertEqual(code, 1, output)

    def test_mapped_extra_node_file_needs_the_node_lines(self):
        extra = both(put("site/AGENTS.md", "# site\n"), add(ROOT, "- `site/` — node\n"))
        code, output = self.lint(0, extra)
        self.assertEqual(code, 1)
        for line in SETTINGS["nodes"]["lines"]:
            self.assertTrue(any(found.startswith("error site/AGENTS.md:") and line in found
                                for found in output), (line, output))


if __name__ == "__main__":
    unittest.main()

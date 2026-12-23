"""Tests for the veles half of the agent-file check, and the exact harness settings of the other half.

Each fixture is a throwaway git repository, so tests exercise the same git calls the
real run uses without touching this checkout. Stdlib only; Python 3.8 compatible.
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

CHECKS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, CHECKS)

from check_agent_files import (  # noqa: E402
    CODEOWNER_SAMPLE_PATHS,
    NESTED_EXCLUSIVE_DOCS,
    NODE_FILES,
    SCOPES,
    check_claude_hooks,
    check_codeowners,
    check_documented_skills,
    check_hooked_rules,
    check_opencode,
    check_plugin_mentions,
    check_repo,
    check_settings_file,
    list_files,
    main,
    parse_documented_skills,
)

# The brief's literals, repeated here so a wrong constant cannot satisfy its own fixture.
EXPECTED_NOTICE_ROOT = (
    "> **Run your agent from the repository root.** Scoped rules in `.agents/rules/` load only from there."
)
EXPECTED_NOTICE_NESTED = (
    "> **Run your agent from the repository root.** Scoped rules in `.agents/rules/` load only from there; "
    "if you started in this folder, read this folder's rule files listed below by hand."
)
EXPECTED_NODE_FILES = (
    "android/AGENTS.md",
    "web-extension/AGENTS.md",
    "rust/AGENTS.md",
    "protocol/AGENTS.md",
    "native-bridge/AGENTS.md",
    "native-bridge/host/AGENTS.md",
    "native-bridge/installer/AGENTS.md",
    "native-bridge/installer/macos/AGENTS.md",
    "native-bridge/installer/windows/AGENTS.md",
    "verify/AGENTS.md",
    "scripts/AGENTS.md",
    "docs/AGENTS.md",
)
EXPECTED_EXCLUSIVE = ("docs/AGENTS.md", "native-bridge/AGENTS.md")
# The brief's scope map, repeated here so a wrong constant cannot satisfy its own fixture.
EXPECTED_SCOPES = (
    "repo",
    "android",
    "web-extension",
    "rust",
    "protocol",
    "native-bridge",
    "host",
    "installer",
    "macos",
    "windows",
    "verify",
    "scripts",
    "docs",
)
# The brief's documented OpenSpec skill list, repeated here so a wrong parser cannot satisfy
# its own fixture. `docs/openspec-skills.md` is the authoritative source at check time.
EXPECTED_OPENSPEC_SKILLS = (
    "openspec-apply-change",
    "openspec-archive-change",
    "openspec-bulk-archive-change",
    "openspec-continue-change",
    "openspec-explore",
    "openspec-ff-change",
    "openspec-new-change",
    "openspec-propose",
    "openspec-sync-specs",
    "openspec-update-change",
    "openspec-verify-change",
)
# The Global Constraints override targets, repeated here verbatim.
EXPECTED_OVERRIDE_TARGETS = {
    "android/AGENTS.md": ["docs"],
    "web-extension/AGENTS.md": ["docs"],
    "rust/AGENTS.md": ["docs"],
    "protocol/AGENTS.md": ["docs"],
    "native-bridge/host/AGENTS.md": ["docs", "native-host"],
    "native-bridge/installer/AGENTS.md": ["docs"],
    "native-bridge/installer/macos/AGENTS.md": ["docs"],
    "native-bridge/installer/windows/AGENTS.md": ["docs"],
    "verify/AGENTS.md": ["docs"],
    "scripts/AGENTS.md": ["docs"],
    ".github/CODEOWNERS": ["docs"],
    ".github/components.json": ["tooling", "docs"],
    ".github/workflows/check-docs.yml": ["docs", "tooling"],
    "scripts/verify-commands.json": ["docs", "tooling"],
}
EXPECTED_CODEOWNER_PATTERNS = (
    "/opencode.json",
    "/.claude/",
    "/.mcp.json",
    "/.agents/",
    "**/AGENTS.md",
    "/docs/superspec-workflow.md",
    "/docs/agent-guidance.md",
    "/docs/openspec-workflow.md",
    "/docs/opencode-rules.md",
    "/openspec/config.yaml",
    "/openspec/schemas/",
    "/scripts/agent_rules.py",
    "/scripts/opencode-hooked-rules/",
)
# The agent harness hook runtime's command and the timeouts its `install` writes, repeated here
# rather than imported from the module under test. Every event holds this entry alone.
RUNTIME_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.agents/harness/hook-runtime/claude.mjs"'
RUNTIME_FILE = ".agents/harness/hook-runtime/claude.mjs"
RUNTIME_TIMEOUTS = {
    "PreToolUse": 30,
    "PostToolUse": 1800,
    "PostToolUseFailure": 1800,
    "UserPromptSubmit": 10,
    "Stop": 1800,
    "SubagentStop": 1800,
    "PreCompact": 10,
    "SessionStart": 10,
}
# The entry the Python rule engine had until the harness took over; it must not come back.
OLD_ENGINE_COMMAND = 'python3 -I "$CLAUDE_PROJECT_DIR/scripts/agent_rules.py" hook --format claude'
OPENCODE_PACKAGE = "opencode-rules@>=2.0.0 <3"
# The hooked-rule plugin the hook runtime replaced; it must not come back.
OLD_PLUGIN = "./scripts/opencode-hooked-rules"
RUNTIME_PLUGIN = "./.agents/harness/hook-runtime/opencode"
RUNTIME_PLUGIN_INDEX = ".agents/harness/hook-runtime/opencode/index.mjs"
# The three always-on `repo-*` rules the root AGENTS.md lists, once the five workflow rules moved
# to `.agents/hooked-rules/`.
EXPECTED_REPO_RULES = (
    "repo-no-time-based-tests.md",
    "repo-tracker-intake.md",
    "repo-signing-keys.md",
)
# Every rule that moved; the value is its file name under `.agents/hooked-rules/`.
EXPECTED_MOVED_RULES = {
    "repo-conventional-commits.md": "repo-commit-types.md",
    "repo-pre-push-checks.md": "repo-pre-push-checks.md",
    "repo-real-device-testing.md": "repo-real-device-testing.md",
    "repo-review-models.md": "repo-review-models.md",
    "repo-superspec-closeout.md": "repo-superspec-closeout.md",
    "repo-superspec-review-gate.md": "repo-superspec-review-gate.md",
}
HOOKED_DIR = ".agents/hooked-rules/"
HOOKED_NAME = "repo-commit-types.md"
HOOKED_PATH = HOOKED_DIR + HOOKED_NAME
# Every hooked rule the clean fixture carries: one per moved rule's new path, so a deleted target
# is a missing rule and not an otherwise empty directory.
HOOKED_TARGETS = tuple(sorted(set(EXPECTED_MOVED_RULES.values())))
HOOKED_TEXT = '---\npointer: "Fixture."\ngates: ["\\\\bgit\\\\b"]\n---\nFixture body.\n'


def skill_section(skills):
    lines = ["## OpenSpec skills", ""]
    lines.extend("- `%s`" % name for name in skills)
    return lines


def nested_text(
    node, notice=EXPECTED_NOTICE_NESTED, rules=True, target_lines=None, commands=None
):
    lines = ["# %s/AGENTS.md" % node, ""]
    if notice is not None:
        lines.extend([notice, ""])
    lines.extend(["## Commands", ""])
    if commands:
        lines.extend(["Run from the repository root:", "", "```bash"])
        lines.extend(commands)
        lines.extend(["```", ""])
    else:
        lines.extend(["None.", ""])
    if rules:
        lines.extend(["## Rules", "", "Follow `.agents/rules/`."])
    else:
        lines.extend(["## Notes", "", "No rules section here."])
    if target_lines is not None:
        if len(lines) > target_lines:
            raise AssertionError("base nested text is already %d lines" % len(lines))
        lines.extend(["Filler line for the line cap."] * (target_lines - len(lines)))
    return "\n".join(lines) + "\n"


def contributing_text(mention=True):
    lines = ["# Contributing", ""]
    if mention:
        lines.extend(
            [
                "- **OpenCode** needs the `opencode-rules` plugin at the range pinned in `opencode.json`.",
                "",
            ]
        )
    lines.extend(["## Build", "", "Run the build."])
    return "\n".join(lines) + "\n"


def opencode_text(
    package=OPENCODE_PACKAGE,
    plugins=None,
    extra=None,
    directories=(".agents/rules",),
):
    if plugins is None:
        plugins = [
            {"package": package, "options": {"additionalRuleDirectories": list(directories)}},
            RUNTIME_PLUGIN,
        ]
    data = {"$schema": "https://opencode.ai/config.json", "plugins": plugins}
    if extra:
        data.update(extra)
    return json.dumps(data, indent=2) + "\n"


def codeowners_text(patterns=None):
    patterns = tuple(EXPECTED_CODEOWNER_PATTERNS if patterns is None else patterns)
    return "# Agent guidance and configuration.\n" + "".join(
        "%-24s @raidenyn\n" % pattern for pattern in patterns
    )


def hooks_block(drop=None, timeouts=None):
    """The expected `hooks` block: the hook runtime's entry alone on every event.

    ``drop`` names an event to omit; ``timeouts`` replaces an event's timeout.
    """
    block = {}
    for event in RUNTIME_TIMEOUTS:
        if event != drop:
            block[event] = [runtime_entry(event)]
    for event, timeout in (timeouts or {}).items():
        block[event][0]["hooks"][0]["timeout"] = timeout
    return block


def runtime_entry(event):
    """The hook runtime's matcher group for one event."""
    return {
        "hooks": [
            {"type": "command", "command": RUNTIME_COMMAND, "timeout": RUNTIME_TIMEOUTS[event]}
        ]
    }


def settings_text(hooks=None, extra=None):
    data = {"enabledPlugins": {}, "hooks": hooks_block() if hooks is None else hooks}
    if extra:
        data.update(extra)
    return json.dumps(data, indent=2) + "\n"


def root_text(
    dirs=None,
    target_lines=None,
    notice=EXPECTED_NOTICE_ROOT,
    mention=True,
):
    dirs = list(EXPECTED_NODE_FILES if dirs is None else dirs)
    lines = ["# AGENTS.md", ""]
    if notice is not None:
        lines.extend([notice, ""])
    lines.extend(["## Node map", ""])
    for path in dirs:
        node = path[: -len("/AGENTS.md")]
        lines.append("- `%s/` — the %s node." % (node, node))
    if mention:
        lines.extend(
            [
                "",
                "## Tools",
                "",
                "- **OpenCode** needs the `opencode-rules` plugin at the range pinned in `opencode.json`.",
            ]
        )
    lines.extend(["", "## Rules", "", "Repo-wide rules live in `.agents/rules/`:"])
    for index in range(0, len(EXPECTED_REPO_RULES), 2):
        lines.append(
            ", ".join(
                "`.agents/rules/%s`" % name
                for name in EXPECTED_REPO_RULES[index:index + 2]
            )
        )
    if target_lines is not None:
        while len(lines) < target_lines:
            lines.append("Filler line for the line cap.")
        if len(lines) != target_lines:
            raise AssertionError("base root text is already %d lines" % len(lines))
    return "\n".join(lines) + "\n"


def default_overrides():
    overrides = {
        path: ["docs"] for path in EXPECTED_NODE_FILES if path not in EXPECTED_EXCLUSIVE
    }
    for path, target in EXPECTED_OVERRIDE_TARGETS.items():
        overrides[path] = list(target)
    return overrides


FIXTURE_NODES = {"docs": {"paths": ["docs/"]}}
# The smallest table the check accepts: one node, one command, named in the component map so
# the node sets agree.
FIXTURE_TABLE = {
    "version": 1,
    "requirements": {},
    "producers": [],
    "nodes": {
        "docs": {
            "commands": [
                {
                    "id": "docs.offline-check",
                    "kind": "check",
                    "cwd": ".",
                    "run": ["python3", "docs/checks/check_offline.py", "--root", "."],
                    "requires": [],
                    "inputs": [],
                }
            ],
        }
    },
}


def components_json(overrides=None):
    return json.dumps(
        {
            "since": "0" * 40,
            "nodes": FIXTURE_NODES,
            "global-overrides": default_overrides() if overrides is None else overrides,
        },
        indent=2,
    ) + "\n"


def rule_text(frontmatter, body=""):
    """A rule file whose frontmatter is ``frontmatter`` verbatim (no leading `---`)."""
    return "---\n" + frontmatter + "---\n" + body


def repo_rule_text(trigger="always_on"):
    return rule_text("trigger: %s\n" % trigger)


def listed(text, *names):
    """The AGENTS.md text with rule-file mentions appended to its last (``## Rules``) section."""
    lines = text.rstrip("\n").split("\n") + [""]
    for name in names:
        lines.append("- `.agents/rules/%s` — scoped rule for this folder." % name)
    return "\n".join(lines) + "\n"


def clean_files(skills=None):
    skills = list(EXPECTED_OPENSPEC_SKILLS if skills is None else skills)
    files = {
        "AGENTS.md": root_text(),
        "CONTRIBUTING.md": contributing_text(),
        ".github/components.json": components_json(),
        ".github/CODEOWNERS": codeowners_text(),
        "opencode.json": opencode_text(),
        ".claude/settings.json": settings_text(),
        ".agents/skills/.openspec-target": "claude\n",
        RUNTIME_FILE: "// the hook runtime\n",
        RUNTIME_PLUGIN_INDEX: "export default {}\n",
        "scripts/verify-commands.json": json.dumps(FIXTURE_TABLE, indent=2) + "\n",
    }
    for name in HOOKED_TARGETS:
        files[HOOKED_DIR + name] = HOOKED_TEXT
    for name in EXPECTED_REPO_RULES:
        files[".agents/rules/" + name] = repo_rule_text()
    for path in EXPECTED_NODE_FILES:
        node = path[: -len("/AGENTS.md")]
        files[path] = nested_text(node)
    files["docs/AGENTS.md"] = nested_text("docs")
    files["docs/openspec-skills.md"] = "\n".join(skill_section(skills)) + "\n"
    files["docs/agent-guidance.md"] = "# Agent-file guidance\n\nThe 40-line policy.\n"
    files["docs/openspec-workflow.md"] = "# OpenSpec workflow\n\nThe update procedure.\n"
    files["docs/opencode-rules.md"] = "# OpenCode\n\nThe plugin guidance.\n"
    files["docs/android.md"] = "# Android\n\nThe architecture.\n"
    for name in skills:
        files[".agents/skills/%s/SKILL.md" % name] = "# %s\n\nGenerated skill fixture.\n" % name
    return files


def default_symlinks(skills=None):
    skills = list(EXPECTED_OPENSPEC_SKILLS if skills is None else skills)
    links = {".claude/rules": "../.agents/rules"}
    for name in skills:
        links[".claude/skills/" + name] = "../../.agents/skills/" + name
    return links


def write_text(root, rel, text):
    full = os.path.join(root, rel)
    parent = os.path.dirname(full)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(full, "w", encoding="utf-8", newline="") as handle:
        handle.write(text)


def make_repo(tmp, files, symlinks=None):
    """Create a committed fixture repository under ``tmp`` and return its path."""
    root = tempfile.mkdtemp(prefix="repo-", dir=tmp)
    config = os.path.join(tmp, "gitconfig-empty")
    with open(config, "w", encoding="utf-8") as handle:
        handle.write("")

    env = dict(os.environ)
    for name in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"):
        env.pop(name, None)
    env.update(
        {
            "GIT_CONFIG_GLOBAL": config,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_AUTHOR_NAME": "Fixture",
            "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
            "GIT_COMMITTER_NAME": "Fixture",
            "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
            "GIT_AUTHOR_DATE": "2026-01-01T00:00:00+00:00",
            "GIT_COMMITTER_DATE": "2026-01-01T00:00:00+00:00",
        }
    )

    def git(*args):
        result = subprocess.run(
            ["git"] + list(args),
            cwd=root,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if result.returncode != 0:
            raise AssertionError(
                "git %s failed: %s" % (" ".join(args), result.stderr.decode("utf-8", "replace"))
            )
        return result.stdout.decode("utf-8", "replace")

    git("init", "-q", "-b", "master")
    git("config", "core.autocrlf", "false")
    git("config", "core.symlinks", "true")
    for rel, text in files.items():
        write_text(root, rel, text)
    for rel, target in (symlinks or {}).items():
        full = os.path.join(root, rel)
        parent = os.path.dirname(full)
        if parent:
            os.makedirs(parent, exist_ok=True)
        os.symlink(target, full)
    git("add", "-A")
    git("commit", "-q", "--no-verify", "-m", "test: fixture")
    return root


def git_output(root, *args):
    """Run git in ``root`` with the test process's (isolated) environment."""
    result = subprocess.run(
        ["git"] + list(args), cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
    if result.returncode != 0:
        raise AssertionError(
            "git %s failed: %s" % (" ".join(args), result.stderr.decode("utf-8", "replace"))
        )
    return result.stdout.decode("utf-8", "replace")


class AgentFileCheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="veles-agent-files-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        # Isolate every git call this process makes, including the checker's own queries, so a
        # developer's global config, excludes file or attributes cannot change the results.
        config = os.path.join(self.tmp, "gitconfig-empty")
        with open(config, "w", encoding="utf-8") as handle:
            handle.write("")
        self._saved_env = {}
        for name, value in (("GIT_CONFIG_GLOBAL", config), ("GIT_CONFIG_NOSYSTEM", "1")):
            self._saved_env[name] = os.environ.get(name)
            os.environ[name] = value
        self.addCleanup(self._restore_git_env)

    def _restore_git_env(self):
        for name, value in self._saved_env.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value

    def repo(self, files=None, symlinks=None, skills=None):
        if files is None:
            files = clean_files(skills)
        if symlinks is None:
            symlinks = default_symlinks(skills)
        return make_repo(self.tmp, files, symlinks)

    def assert_finding(self, findings, severity, path, fragment):
        matching = [
            finding for finding in findings if finding.path == path and fragment in finding.message
        ]
        self.assertEqual(
            len(matching),
            1,
            "expected one finding for %s containing %r, got %r" % (path, fragment, findings),
        )
        self.assertEqual(matching[0].severity, severity, matching[0])

    def test_constants_are_exact(self):
        import check_agent_files as check_module

        self.assertEqual(tuple(NODE_FILES), EXPECTED_NODE_FILES)
        self.assertEqual(tuple(NESTED_EXCLUSIVE_DOCS), EXPECTED_EXCLUSIVE)
        self.assertEqual(getattr(check_module, "RUNTIME_COMMAND", None), RUNTIME_COMMAND)
        self.assertEqual(dict(check_module.RUNTIME_HOOKS), RUNTIME_TIMEOUTS)

    def test_harness_settings_are_exact(self):
        # An empty or loosened section passes the tools' own `check` and `lint`, so the values are
        # pinned here: an edit of the settings or of `NODE_FILES` selects the docs node.
        path = os.path.join(os.path.dirname(os.path.dirname(CHECKS)), ".agents", "harness.json")
        with open(path, encoding="utf-8") as handle:
            settings = json.load(handle)
        self.assertEqual(settings["instruction-files"], {
            "root": {"cap": 40, "lines": [EXPECTED_NOTICE_ROOT]},
            "nodes": {
                "paths": [name[: -len("/AGENTS.md")] for name in EXPECTED_NODE_FILES],
                "cap": 40,
                "lines": [EXPECTED_NOTICE_NESTED, "## Rules"],
            },
            "claudeMd": "none",
            "legacy": {
                "CLAUDE.local.md": "agent guidance lives in AGENTS.md",
                "CONTRIBUTION.md": "the file is CONTRIBUTING.md",
                ".opencode/": "remove the legacy agent tooling path",
                ".claude/commands/": "remove the legacy agent tooling path",
            },
            "rules": {
                "dir": ".agents/rules",
                "cap": 24000,
                "repoCap": 4096,
                "alwaysOn": list(EXPECTED_REPO_RULES),
                "moved": {
                    name: ".agents/hooked-rules/" + target
                    for name, target in EXPECTED_MOVED_RULES.items()
                },
            },
            "links": {"rules": True, "skills": True},
        })
        self.assertEqual(settings["commits"], {
            "types": ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore",
                      "style", "revert"],
            "scope": "[a-z0-9][a-z0-9./-]*",
            "headerMax": 100,
            "titleMax": 100,
            "squashSuffix": True,
            "breakingNeedsBang": True,
            "blankSecondLine": True,
            "pass": ["^Merge ", "^Revert \"", "^fixup! ", "^squash! ", "^amend! "],
        })
        self.assertEqual(settings["rule-engine"], {
            "rules": ["harness-read-only"],
            "stops": ["superspec-finalize-pending"],
        })
        self.assertEqual(settings["verify-gate"], {
            "base": "origin/master",
            "taskFiles": ["openspec/changes/*/tasks.md"],
            "gates": {
                "turn-end": {
                    "timeoutSeconds": 1740,
                    "commands": [
                        {"id": "task-gate", "command": ["python3", "-I", "scripts/verify_gate.py"]},
                    ],
                },
                "task-end": {
                    "timeoutSeconds": 3600,
                    "commands": [{
                        "id": "push-gate",
                        "command": ["python3", "-I", "scripts/verify_gate.py", "--push"],
                        "dependsOn": ["task-gate"],
                    }],
                },
            },
        })

    def test_clean_fixture_passes(self):
        root = self.repo()
        self.assertEqual(check_repo(root), [])
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(main(["--root", root]), 0)
        self.assertEqual(output.getvalue(), "")

    def test_clean_fixture_has_no_findings(self):
        # The fixture carries a minimal valid command table and the docs it references, so the
        # drift check is clean on the same tree the other checks call clean.
        self.assertEqual(check_repo(self.repo()), [])

    def test_nested_without_override_fails(self):
        overrides = default_overrides()
        del overrides["android/AGENTS.md"]
        files = clean_files()
        files[".github/components.json"] = components_json(overrides)
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", "android/AGENTS.md", "global-overrides")
        self.assertEqual(len(findings), 1, findings)

    def test_main_reports_findings(self):
        files = clean_files()
        del files["docs/openspec-skills.md"]
        root = self.repo(files)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(["--root", root])
        self.assertEqual(code, 1)
        printed = output.getvalue().splitlines()
        self.assertEqual(len(printed), 1, printed)
        self.assertTrue(printed[0].startswith("error docs/openspec-skills.md: "), printed)

    def test_invalid_root_reports_environment_failure(self):
        missing = os.path.join(self.tmp, "does-not-exist")
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(["--root", missing])
        self.assertEqual(code, 1)
        lines = output.getvalue().splitlines()
        self.assertEqual(len(lines), 1, lines)
        self.assertTrue(lines[0].startswith("error %s: " % missing), lines)

        broken = os.path.join(self.tmp, "broken-repo")
        os.makedirs(broken)
        write_text(broken, ".git", "gitdir: /nonexistent/veles\n")
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(["--root", broken])
        self.assertEqual(code, 1)
        printed = output.getvalue()
        self.assertTrue(printed.startswith("error %s: " % broken), printed)
        # Assert our own diagnostic, not Git's version-specific wording.
        self.assertIn("git ls-files", printed)
        self.assertIn("failed in %s" % broken, printed)

    def test_list_files_ignores_ignored_and_keeps_untracked(self):
        files = clean_files()
        files[".gitignore"] = "build/\n"
        root = self.repo(files, symlinks={"docs/link.md": "AGENTS.md"})
        write_text(root, "untracked.md", "# New\n")
        write_text(root, "build/out.txt", "ignored\n")
        listed = list_files(root)
        self.assertIn("AGENTS.md", listed)
        self.assertIn("untracked.md", listed)
        self.assertNotIn("build/out.txt", listed)
        self.assertIn("docs/link.md", listed)
        self.assertEqual([path for path in listed if path.endswith("/")], [])

    def test_list_files_drops_nested_worktree_directory_entry(self):
        root = self.repo()
        nested = os.path.join(root, "nested-wt")
        os.makedirs(nested)
        # A nested repository is enough: git reports it as the directory entry `nested-wt/`,
        # never as files inside it, so list_files must drop the entry rather than call it a file.
        git_output(nested, "init", "-q")
        raw = git_output(root, "ls-files", "-z", "-co", "--exclude-standard").split("\0")
        self.assertIn("nested-wt/", raw)
        listed = list_files(root)
        self.assertNotIn("nested-wt/", listed)
        self.assertEqual([path for path in listed if path.startswith("nested-wt/")], [])

    def test_scopes_map_is_exact(self):
        self.assertEqual(SCOPES, EXPECTED_SCOPES)

    # Hooked rules: only their names and file type; `rule-engine check` owns their format.

    def hooked_findings(self, text, name=HOOKED_NAME):
        files = clean_files()
        files[HOOKED_DIR + name] = text
        return check_repo(self.repo(files))

    def assert_single(self, findings, path, fragment):
        self.assert_finding(findings, "error", path, fragment)
        self.assertEqual(len(findings), 1, findings)

    def test_hooked_nested_dir(self):
        findings = self.hooked_findings(HOOKED_TEXT, name="x/repo-nested.md")
        self.assert_single(findings, HOOKED_DIR + "x/repo-nested.md", "subdirectory")

    def test_hooked_bad_scope_name(self):
        for name, fragment in (
            ("commit-types.md", "no known scope"),
            ("repo-.md", "empty topic"),
            ("repo-notes.txt", "does not end with `.md`"),
        ):
            with self.subTest(name=name):
                self.assert_single(self.hooked_findings("x\n", name=name), HOOKED_DIR + name, fragment)

    def test_hooked_symlink_fails(self):
        files = clean_files()
        del files[HOOKED_PATH]
        files["docs/rule-source.md"] = HOOKED_TEXT
        symlinks = default_symlinks()
        symlinks[HOOKED_PATH] = "../../docs/rule-source.md"
        findings = check_repo(self.repo(files, symlinks))
        self.assert_single(findings, HOOKED_PATH, "symlink")

    def test_hooked_format_is_left_to_the_rule_engine(self):
        root = self.repo()
        with open(os.path.join(root, HOOKED_PATH), "wb") as handle:
            handle.write(b"no frontmatter \xff\n")
        self.assertEqual(check_repo(root), [])

    def test_check_functions_accept_the_real_tree_shape(self):
        root = self.repo()
        files = list_files(root)
        self.assertEqual(check_settings_file(root), [])
        self.assertEqual(check_documented_skills(root, files), [])
        self.assertEqual(check_opencode(root), [])
        self.assertEqual(check_codeowners(root), [])
        self.assertEqual(check_claude_hooks(root), [])
        self.assertEqual(check_plugin_mentions(root), [])
        self.assertEqual(check_hooked_rules(root, files), [])

    def test_documented_skill_section_parses(self):
        text = "# x\n\n## OpenSpec skills\n\n- `alpha`\n- `beta`\n\n## Next\n\n- `gamma`\n"
        self.assertEqual(parse_documented_skills(text), ("alpha", "beta"))
        self.assertEqual(
            parse_documented_skills("\n".join(skill_section(EXPECTED_OPENSPEC_SKILLS))),
            EXPECTED_OPENSPEC_SKILLS,
        )
        self.assertEqual(parse_documented_skills(""), ())

    def test_skill_set_must_equal_documented_list(self):
        extra = "openspec-extra-change"
        files, symlinks = clean_files(), default_symlinks()
        files[".agents/skills/%s/SKILL.md" % extra] = "# extra\n"
        symlinks[".claude/skills/" + extra] = "../../.agents/skills/" + extra
        findings = check_repo(self.repo(files, symlinks))
        self.assert_finding(
            findings, "error", ".agents/skills/" + extra, "not listed under `## OpenSpec skills`"
        )
        self.assertEqual(len(findings), 1, findings)

        # Adding the skill and its doc bullet together passes.
        skills = list(EXPECTED_OPENSPEC_SKILLS) + [extra]
        self.assertEqual(check_repo(self.repo(clean_files(skills), default_symlinks(skills))), [])

        # A skill that still exists but was dropped from the doc fails in the other direction.
        dropped = "openspec-verify-change"
        files, symlinks = clean_files(), default_symlinks()
        del files[".agents/skills/%s/SKILL.md" % dropped]
        del symlinks[".claude/skills/" + dropped]
        findings = check_repo(self.repo(files, symlinks))
        self.assert_finding(
            findings,
            "error",
            ".agents/skills/" + dropped,
            "is listed under `## OpenSpec skills` in docs/openspec-skills.md but is missing",
        )
        self.assertEqual(len(findings), 1, findings)

        # Updating the doc together with the skill set passes.
        skills = [name for name in EXPECTED_OPENSPEC_SKILLS if name != dropped]
        self.assertEqual(check_repo(self.repo(clean_files(skills), default_symlinks(skills))), [])

    def test_missing_documented_skill_list_fails(self):
        files = clean_files()
        del files["docs/openspec-skills.md"]
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings, "error", "docs/openspec-skills.md", "expected OpenSpec skill list"
        )
        self.assertEqual(len(findings), 1, findings)

    def test_settings_json_symlink_fails(self):
        files = clean_files()
        del files[".claude/settings.json"]
        symlinks = default_symlinks()
        symlinks[".claude/settings.json"] = "settings-target.json"
        findings = check_repo(self.repo(files, symlinks))
        self.assert_finding(findings, "error", ".claude/settings.json", "must not be a symlink")
        self.assertEqual(len(findings), 1, findings)

    def test_settings_worktree_symlink_fails(self):
        # The index still records a regular file (100644); only the unstaged worktree entry is
        # a symlink, so the index-only link test would miss it.
        root = self.repo()
        os.unlink(os.path.join(root, ".claude/settings.json"))
        os.symlink("settings-target.json", os.path.join(root, ".claude/settings.json"))
        findings = check_repo(root)
        self.assert_finding(findings, "error", ".claude/settings.json", "must not be a symlink")
        self.assertEqual(len(findings), 1, findings)

    def test_openspec_target_marker_excluded(self):
        root = self.repo()
        self.assertEqual(check_repo(root), [])
        self.assertIn(".agents/skills/.openspec-target", list_files(root))
        self.assertFalse(any(".openspec-target" in found.path for found in check_repo(root)))
        files = clean_files()
        del files[".agents/skills/.openspec-target"]
        self.assertEqual(check_repo(self.repo(files)), [])

    def test_override_absent(self):
        overrides = default_overrides()
        del overrides["scripts/verify-commands.json"]
        files = clean_files()
        files[".github/components.json"] = components_json(overrides)
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings,
            "error",
            "scripts/verify-commands.json",
            "has no entry in .github/components.json global-overrides",
        )
        self.assertEqual(len(findings), 1, findings)

    def test_override_wrong_owners(self):
        overrides = default_overrides()
        overrides["scripts/verify-commands.json"] = ["docs"]
        files = clean_files()
        files[".github/components.json"] = components_json(overrides)
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings, "error", "scripts/verify-commands.json", "expected exactly"
        )
        self.assertEqual(len(findings), 1, findings)

    def test_override_target_sets_exact(self):
        cases = (
            ("native-bridge/host/AGENTS.md", ["docs"], "native-bridge/host/AGENTS.md", "native-host"),
            ("android/AGENTS.md", ["android"], "android/AGENTS.md", "expected exactly"),
            (
                ".github/workflows/check-docs.yml",
                ["docs"],
                ".github/workflows/check-docs.yml",
                "tooling",
            ),
            (".github/components.json", ["tooling"], ".github/components.json", "expected exactly"),
        )
        for key, target, path, fragment in cases:
            with self.subTest(key=key):
                overrides = default_overrides()
                overrides[key] = target
                files = clean_files()
                files[".github/components.json"] = components_json(overrides)
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", path, "global-overrides")
                self.assert_finding(findings, "error", path, fragment)
                self.assertEqual(len(findings), 1, findings)

    def test_codeowners_missing_entry_fails(self):
        for pattern in (
            "/.claude/",
            "**/AGENTS.md",
            "/.agents/",
            "/docs/superspec-workflow.md",
            "/docs/agent-guidance.md",
            "/docs/openspec-workflow.md",
            "/docs/opencode-rules.md",
            "/openspec/config.yaml",
            "/openspec/schemas/",
            "/scripts/agent_rules.py",
            "/scripts/opencode-hooked-rules/",
        ):
            with self.subTest(pattern=pattern):
                patterns = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != pattern]
                files = clean_files()
                files[".github/CODEOWNERS"] = codeowners_text(patterns)
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", ".github/CODEOWNERS", pattern)
                self.assertEqual(len(findings), 1, findings)

        # `/.mcp.json` is required only when that file exists.
        without_mcp = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != "/.mcp.json"]
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text(without_mcp)
        self.assertEqual(check_repo(self.repo(files)), [])
        files[".mcp.json"] = "{}\n"
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", ".github/CODEOWNERS", "/.mcp.json")
        self.assertEqual(len(findings), 1, findings)

        files = clean_files()
        del files[".github/CODEOWNERS"]
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", ".github/CODEOWNERS", "is missing")
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_pattern_without_owner_fails(self):
        # A bare pattern matches files but assigns no reviewer, so it is not coverage.
        patterns = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != "/.agents/"]
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text(patterns) + "/.agents/\n"
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings, "error", ".github/CODEOWNERS", "has no owner on the `/.agents/` pattern"
        )
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_later_ownerless_rule_removes_ownership(self):
        # GitHub uses the last matching rule, so a later bare line overrides an earlier owner.
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text() + "/opencode.json\n"
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", ".github/CODEOWNERS", "`/opencode.json` pattern")
        self.assert_finding(findings, "error", ".github/CODEOWNERS", "last matching rule")
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_ownerless_wildcard_removes_all_ownership(self):
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text() + "*\n"
        findings = check_repo(self.repo(files))
        # One finding per sample path, not per required pattern: the clean fixture has no
        # `.mcp.json`, so that pattern's sample is never added.
        self.assertEqual(len(findings), len(CODEOWNER_SAMPLE_PATHS), findings)
        self.assertTrue(all(finding.path == ".github/CODEOWNERS" for finding in findings), findings)
        self.assertTrue(
            any("last matching rule `*`" in finding.message for finding in findings), findings
        )
        for sample in (
            "docs/superspec-workflow.md",
            "openspec/config.yaml",
            "openspec/schemas/superspec/schema.yaml",
        ):
            self.assert_finding(findings, "error", ".github/CODEOWNERS", sample)

    def test_codeowners_broader_line_does_not_count(self):
        # A broader `/openspec/` line covers the files but is not the required literal pattern.
        patterns = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != "/openspec/schemas/"]
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text(patterns) + "/openspec/ @raidenyn\n"
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", ".github/CODEOWNERS", "/openspec/schemas/")
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_restating_line_with_owner_passes(self):
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text() + "/opencode.json @raidenyn\n"
        self.assertEqual(check_repo(self.repo(files)), [])

    def test_codeowners_ownerless_directory_rule_without_slash_fails(self):
        # GitHub treats a directory pattern without a trailing slash as covering its contents.
        cases = (
            ("/.claude", ".claude/settings.json"),
            ("/.agents", ".agents/hooked-rules/repo-commit-types.md"),
            ("/android", "android/AGENTS.md"),
        )
        for pattern, sample in cases:
            with self.subTest(pattern=pattern, sample=sample):
                files = clean_files()
                files[".github/CODEOWNERS"] = codeowners_text() + pattern + "\n"
                findings = check_repo(self.repo(files))
                self.assert_finding(
                    findings,
                    "error",
                    ".github/CODEOWNERS",
                    "last matching rule `%s`" % pattern,
                )
                self.assertEqual(len(findings), 1, findings)

    def test_codeowners_owned_directory_rule_without_slash_passes(self):
        for pattern in ("/.claude", "/.agents", "/android"):
            with self.subTest(pattern=pattern):
                files = clean_files()
                files[".github/CODEOWNERS"] = codeowners_text() + pattern + " @raidenyn\n"
                self.assertEqual(check_repo(self.repo(files)), [])

    def test_codeowners_engine_missing(self):
        patterns = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != "/scripts/agent_rules.py"]
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text(patterns)
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings, "error", ".github/CODEOWNERS", "is missing the `/scripts/agent_rules.py`"
        )
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_plugin_missing(self):
        patterns = [
            item for item in EXPECTED_CODEOWNER_PATTERNS if item != "/scripts/opencode-hooked-rules/"
        ]
        files = clean_files()
        files[".github/CODEOWNERS"] = codeowners_text(patterns)
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings,
            "error",
            ".github/CODEOWNERS",
            "is missing the `/scripts/opencode-hooked-rules/`",
        )
        self.assertEqual(len(findings), 1, findings)

    def test_codeowners_engine_and_plugin_without_owner_fail(self):
        cases = (
            ("/scripts/agent_rules.py", "scripts/agent_rules.py"),
            ("/scripts/opencode-hooked-rules/", "scripts/opencode-hooked-rules/index.js"),
        )
        for pattern, sample in cases:
            with self.subTest(pattern=pattern):
                patterns = [item for item in EXPECTED_CODEOWNER_PATTERNS if item != pattern]
                files = clean_files()
                files[".github/CODEOWNERS"] = codeowners_text(patterns) + pattern + "\n"
                findings = check_repo(self.repo(files))
                self.assert_finding(
                    findings,
                    "error",
                    ".github/CODEOWNERS",
                    "has no owner on the `%s` pattern for `%s`" % (pattern, sample),
                )
                self.assertEqual(len(findings), 1, findings)

    def test_codeowners_engine_and_plugin_shadowed_fail(self):
        # A later ownerless rule shadows the earlier owned entry for the engine and the plugin.
        for pattern in ("/scripts/agent_rules.py", "/scripts/opencode-hooked-rules/"):
            with self.subTest(pattern=pattern):
                files = clean_files()
                files[".github/CODEOWNERS"] = codeowners_text() + pattern + "\n"
                findings = check_repo(self.repo(files))
                self.assert_finding(
                    findings, "error", ".github/CODEOWNERS", "`%s` pattern" % pattern
                )
                self.assert_finding(findings, "error", ".github/CODEOWNERS", "last matching rule")
                self.assertEqual(len(findings), 1, findings)

    def test_hooks_clean(self):
        self.assertEqual(check_claude_hooks(self.repo()), [])
        self.assertEqual(check_repo(self.repo()), [])

    def settings_findings(self, block):
        """The findings for ``block``; one fixture repository serves every case of a test."""
        if getattr(self, "settings_root", None) is None:
            self.settings_root = self.repo()
        write_text(self.settings_root, ".claude/settings.json", settings_text(block))
        return check_claude_hooks(self.settings_root)

    def test_every_event_holds_the_runtime_alone(self):
        for event in RUNTIME_TIMEOUTS:
            with self.subTest(event=event, kind="missing event"):
                self.assert_single(
                    self.settings_findings(hooks_block(drop=event)),
                    ".claude/settings.json",
                    "hook %s is missing" % event,
                )
            with self.subTest(event=event, kind="the old engine first"):
                block = hooks_block()
                old = {"type": "command", "command": OLD_ENGINE_COMMAND, "timeout": 5}
                block[event].insert(0, {"hooks": [old]})
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s has 2 entries; expected exactly 1" % event,
                )
            with self.subTest(event=event, kind="only the old engine"):
                block = hooks_block()
                block[event][0]["hooks"][0]["command"] = OLD_ENGINE_COMMAND
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s has command" % event,
                )
            with self.subTest(event=event, kind="second command"):
                block = hooks_block()
                block[event][0]["hooks"].append({"type": "command", "command": "true", "timeout": 5})
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s must hold exactly one command" % event,
                )
            with self.subTest(event=event, kind="matcher"):
                block = hooks_block()
                block[event][0]["matcher"] = "Bash"
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s entry has unexpected key `matcher`" % event,
                )
            with self.subTest(event=event, kind="timeout"):
                self.assert_single(
                    self.settings_findings(hooks_block(timeouts={event: 5})),
                    ".claude/settings.json",
                    "hook %s has timeout 5; expected %d" % (event, RUNTIME_TIMEOUTS[event]),
                )
            with self.subTest(event=event, kind="no timeout"):
                block = hooks_block()
                del block[event][0]["hooks"][0]["timeout"]
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s has no timeout" % event,
                )

    def test_runtime_missing_fails(self):
        files = clean_files()
        del files[RUNTIME_FILE]
        self.assert_single(check_repo(self.repo(files)), RUNTIME_FILE, "is missing")

    def test_hooks_settings_unreadable_or_without_hooks_fail(self):
        files = clean_files()
        del files[".claude/settings.json"]
        findings = check_claude_hooks(self.repo(files))
        self.assert_finding(findings, "error", ".claude/settings.json", "is missing")
        self.assertEqual(len(findings), 1, findings)
        for name, text, fragment in (
            ("invalid", "{not json", "is not valid JSON"),
            ("array", "[]\n", "must be a JSON object"),
            ("no hooks", json.dumps({"enabledPlugins": {}}) + "\n", "has no `hooks` block"),
            ("hooks list", json.dumps({"hooks": []}) + "\n", "has no `hooks` block"),
        ):
            with self.subTest(name=name):
                files = clean_files()
                files[".claude/settings.json"] = text
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", ".claude/settings.json", fragment)
                self.assertEqual(len(findings), 1, findings)

    def test_hooks_malformed_entry_fails(self):
        for name, value in (("string", "x"), ("empty list", []), ("entry not object", ["x"])):
            with self.subTest(name=name):
                block = hooks_block()
                block["PreToolUse"] = value
                files = clean_files()
                files[".claude/settings.json"] = settings_text(block)
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", ".claude/settings.json", "hook PreToolUse")
                self.assertEqual(len(findings), 1, findings)
        block = hooks_block()
        block["PreToolUse"][0]["hooks"][0]["type"] = "prompt"
        files = clean_files()
        files[".claude/settings.json"] = settings_text(block)
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", ".claude/settings.json", "hook PreToolUse has type")
        self.assertEqual(len(findings), 1, findings)

    def test_hooks_timeout_must_be_the_exact_integer(self):
        for name, value in (("string", "10"), ("float", 10.0), ("bool", True), ("other", 6)):
            with self.subTest(name=name):
                files = clean_files()
                files[".claude/settings.json"] = settings_text(
                    hooks_block(timeouts={"PreCompact": value})
                )
                findings = check_repo(self.repo(files))
                self.assert_finding(
                    findings, "error", ".claude/settings.json", "hook PreCompact has timeout"
                )
                self.assertEqual(len(findings), 1, findings)

    def _hooks_findings_for_bytes(self, data):
        root = self.repo()
        with open(os.path.join(root, ".claude/settings.json"), "wb") as handle:
            handle.write(data)
        return check_repo(root)

    def test_hooks_settings_invalid_utf8_fails(self):
        valid = settings_text().encode("utf-8")
        findings = self._hooks_findings_for_bytes(valid.replace(b'"enabledPlugins"', b'"enabled\xffPlugins"'))
        self.assert_finding(findings, "error", ".claude/settings.json", "is not valid UTF-8")
        self.assertEqual(len(findings), 1, findings)

    def test_hooks_settings_non_json_constant_fails(self):
        for constant in ("NaN", "Infinity", "-Infinity"):
            with self.subTest(constant=constant):
                text = settings_text(extra={"limit": 0}).replace('"limit": 0', '"limit": ' + constant)
                findings = self._hooks_findings_for_bytes(text.encode("utf-8"))
                self.assert_finding(findings, "error", ".claude/settings.json", "non-JSON constant")
                self.assertEqual(len(findings), 1, findings)

    def test_hooks_settings_duplicate_key_fails(self):
        text = settings_text()
        # A second `PreToolUse` member would silently replace the first (last wins).
        duplicate = text.replace('"PreToolUse": [', '"PreToolUse": [], "PreToolUse": [', 1)
        findings = self._hooks_findings_for_bytes(duplicate.encode("utf-8"))
        self.assert_finding(findings, "error", ".claude/settings.json", "duplicate key `PreToolUse`")
        self.assertEqual(len(findings), 1, findings)
        nested = text.replace('"type": "command",', '"type": "command", "type": "command",', 1)
        findings = self._hooks_findings_for_bytes(nested.encode("utf-8"))
        self.assert_finding(findings, "error", ".claude/settings.json", "duplicate key `type`")
        self.assertEqual(len(findings), 1, findings)

    def test_hooks_settings_duplicate_surrogate_key_is_ascii_and_printable(self):
        # `"\ud800"` is ASCII on disk and passes UTF-8 decoding, but decodes to a lone surrogate
        # that a strict stdout cannot encode, so the finding must carry an escaped form.
        text = settings_text().replace(
            '"enabledPlugins": {}', '"enabledPlugins": {}, "\\ud800": 1, "\\ud800": 2', 1
        )
        self.assertIn('"\\ud800": 1, "\\ud800": 2', text)
        root = self.repo()
        with open(os.path.join(root, ".claude/settings.json"), "wb") as handle:
            handle.write(text.encode("utf-8"))
        findings = check_repo(root)
        self.assert_finding(findings, "error", ".claude/settings.json", "duplicate key")
        self.assertEqual(len(findings), 1, findings)
        message = findings[0].message
        self.assertIn("\\ud800", message)
        self.assertTrue(message.isascii() and "\n" not in message, message)
        raw = io.BytesIO()
        stdout = io.TextIOWrapper(raw, encoding="utf-8", errors="strict", newline="\n")
        with contextlib.redirect_stdout(stdout):
            code = main(["--root", root])
        stdout.flush()
        self.assertEqual(code, 1)
        self.assertIn(b"duplicate key", raw.getvalue())

    def test_hooks_reject_any_extra_key_on_a_hook_command(self):
        for key, value in (
            ("async", True),
            ("async", False),
            ("onFailure", "ignore"),
            ("if", "Bash(git *)"),
            ("shell", "powershell"),
            ("statusMessage", "x"),
        ):
            for event in RUNTIME_TIMEOUTS:
                with self.subTest(key=key, value=value, event=event):
                    block = hooks_block()
                    block[event][0]["hooks"][0][key] = value
                    self.assert_single(
                        self.settings_findings(block),
                        ".claude/settings.json",
                        "hook %s has unexpected key `%s`" % (event, key),
                    )

    def test_hooks_reject_any_extra_key_on_an_entry(self):
        for event in RUNTIME_TIMEOUTS:
            with self.subTest(event=event):
                block = hooks_block()
                block[event][0]["disabled"] = True
                self.assert_single(
                    self.settings_findings(block),
                    ".claude/settings.json",
                    "hook %s entry has unexpected key `disabled`" % event,
                )

    def test_disable_all_hooks_truthy_fails(self):
        for value in (True, 1, "yes", ["x"], {"a": 1}):
            with self.subTest(value=value):
                files = clean_files()
                files[".claude/settings.json"] = settings_text(extra={"disableAllHooks": value})
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", ".claude/settings.json", "disableAllHooks")
                self.assertEqual(len(findings), 1, findings)

    def test_disable_all_hooks_falsy_passes(self):
        for value in (False, 0, "", None, [], {}):
            with self.subTest(value=value):
                files = clean_files()
                files[".claude/settings.json"] = settings_text(extra={"disableAllHooks": value})
                self.assertEqual(check_repo(self.repo(files)), [])

    def test_missing_runtime_without_hooks_is_not_a_second_finding(self):
        files = clean_files()
        del files[RUNTIME_FILE]
        files[".claude/settings.json"] = json.dumps({"enabledPlugins": {}}) + "\n"
        findings = check_claude_hooks(self.repo(files))
        self.assert_finding(findings, "error", ".claude/settings.json", "has no `hooks` block")
        self.assertEqual(len(findings), 1, findings)

    def test_hooks_keep_other_settings(self):
        files = clean_files()
        files[".claude/settings.json"] = settings_text(extra={"model": "x"})
        self.assertEqual(check_repo(self.repo(files)), [])

    def test_opencode_extra_key_fails(self):
        files = clean_files()
        files["opencode.json"] = opencode_text(extra={"model": "x"})
        findings = check_repo(self.repo(files))
        self.assert_finding(findings, "error", "opencode.json", "unexpected key `model`")
        self.assertEqual(len(findings), 1, findings)

    def pinned_entry(self):
        return {
            "package": OPENCODE_PACKAGE,
            "options": {"additionalRuleDirectories": [".agents/rules"]},
        }

    def opencode_findings(self, plugins):
        files = clean_files()
        files["opencode.json"] = opencode_text(plugins=plugins)
        return check_repo(self.repo(files))

    def test_opencode_two_entries_ok(self):
        for plugins in (
            [self.pinned_entry(), RUNTIME_PLUGIN],
            [RUNTIME_PLUGIN, self.pinned_entry()],
        ):
            with self.subTest(plugins=plugins):
                self.assertEqual(self.opencode_findings(plugins), [])

    def test_opencode_wrong_number_of_plugins_fails(self):
        for plugins in (
            [self.pinned_entry(), OLD_PLUGIN, RUNTIME_PLUGIN],
            [self.pinned_entry(), RUNTIME_PLUGIN, "./scripts/other-plugin"],
            [self.pinned_entry()],
            [],
        ):
            with self.subTest(plugins=plugins):
                self.assert_single(self.opencode_findings(plugins), "opencode.json", "exactly two")

    def test_opencode_second_pinned_entry_fails(self):
        findings = self.opencode_findings([self.pinned_entry(), self.pinned_entry()])
        self.assert_finding(
            findings, "error", "opencode.json", "has no local plugin `%s`" % RUNTIME_PLUGIN
        )
        self.assert_finding(findings, "error", "opencode.json", "second `opencode-rules` entry")

    def test_opencode_duplicate_local_entry(self):
        findings = self.opencode_findings([RUNTIME_PLUGIN, RUNTIME_PLUGIN])
        self.assert_finding(
            findings,
            "error",
            "opencode.json",
            "local plugin `%s` is declared 2 times" % RUNTIME_PLUGIN,
        )
        self.assert_finding(findings, "error", "opencode.json", "has no `opencode-rules` entry")

    def test_opencode_wrong_local_string(self):
        for wrong in (
            OLD_PLUGIN,
            RUNTIME_PLUGIN + "/index.mjs",
            RUNTIME_PLUGIN + "/",
            RUNTIME_PLUGIN[len("./"):],
            "./scripts/other",
            "",
        ):
            with self.subTest(entry=wrong):
                findings = self.opencode_findings([self.pinned_entry(), wrong])
                self.assert_finding(
                    findings,
                    "error",
                    "opencode.json",
                    "plugin string `%s` is not `%s`" % (wrong, RUNTIME_PLUGIN),
                )
                self.assert_finding(
                    findings, "error", "opencode.json", "has no local plugin `%s`" % RUNTIME_PLUGIN
                )

    def test_opencode_other_entry_types(self):
        for wrong in (7, None, ["x"], {"package": "other-plugin@1.0.0"}):
            with self.subTest(entry=wrong):
                findings = self.opencode_findings([self.pinned_entry(), wrong])
                self.assertTrue(findings)
                self.assertTrue(all(f.path == "opencode.json" for f in findings), findings)

    def test_opencode_runtime_plugin_missing_index(self):
        files = clean_files()
        del files[RUNTIME_PLUGIN_INDEX]
        self.assert_single(
            check_repo(self.repo(files)),
            "opencode.json",
            "local plugin `%s` has no `index.mjs`" % RUNTIME_PLUGIN,
        )

    def test_opencode_unpinned_fails(self):
        cases = (
            ("", "no version constraint"),
            ("@latest", "dist-tag"),
            ("@*", "unbounded"),
            ("@^1.0.0", "below 2.0.0"),
            ("@>=1.0.0 <3", "below 2.0.0"),
            ("@<=2.9.9", "below 2.0.0"),
            ("@2.1.0", "exact pin"),
            ("@=2.1.0 <3", "exact pin"),
            ("@>=2.1.0 <=2.1.0", "exact pin"),
            ("@2.1.0 >=2 <3", "exact pin"),
            ("@>2.1.0 <2.1.2", "exact pin"),
            ("@>=2.1.0 <2.1.1", "exact pin"),
            ("@>2.1.0 <=2.1.1", "exact pin"),
            ("@>2.0.0 <2.0.2", "exact pin"),
            ("@>=2.0.0 <4", "3.0.0 and above"),
            ("@3.x", "3.0.0 and above"),
            ("@>=3.0.0", "no upper bound"),
            ("@^2.0.0-beta.1", "not a semver range"),
            ("@v2.0.0", "`v` prefix"),
        )
        for suffix, fragment in cases:
            with self.subTest(spec=suffix):
                files = clean_files()
                files["opencode.json"] = opencode_text(package="opencode-rules" + suffix)
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", "opencode.json", fragment)
                self.assertEqual(len(findings), 1, findings)

    def test_opencode_range_accepted(self):
        specs = (
            ">=2.0.0 <3",
            ">= 2.0.0 < 3",
            ">1 <3",
            "^2.0.0",
            "^2",
            "~2.1.0",
            "2.x",
            "2.1.x",
            ">=2.1.0 <3.0.0",
            "~2",
            ">=2.0.0 <2.1.0",
            ">2.0.0 <2.0.3",
            ">=2.0.0 <=2.9.9",
            ">2.9.0 <3",
        )
        for spec in specs:
            with self.subTest(spec=spec):
                files = clean_files()
                files["opencode.json"] = opencode_text(package="opencode-rules@" + spec)
                self.assertEqual(check_repo(self.repo(files)), [])

    def test_opencode_missing_rules_dir_fails(self):
        for directories in ((".agents/other",), ()):
            with self.subTest(directories=directories):
                files = clean_files()
                files["opencode.json"] = opencode_text(directories=directories)
                findings = check_repo(self.repo(files))
                self.assert_finding(
                    findings,
                    "error",
                    "opencode.json",
                    "`options.additionalRuleDirectories` must contain `.agents/rules`",
                )
                self.assertEqual(len(findings), 1, findings)

    def test_plugin_mention_required_in_root_and_contributing(self):
        files = clean_files()
        files["AGENTS.md"] = root_text(mention=False)
        files["CONTRIBUTING.md"] = contributing_text(mention=False)
        findings = check_repo(self.repo(files))
        self.assert_finding(
            findings, "error", "AGENTS.md", "does not mention the `opencode-rules` plugin"
        )
        self.assert_finding(
            findings, "error", "CONTRIBUTING.md", "does not mention the `opencode-rules` plugin"
        )
        self.assertEqual(len(findings), 2, findings)

    def test_plugin_range_not_repeated_in_docs(self):
        for path in (
            "AGENTS.md",
            "CONTRIBUTING.md",
            "docs/AGENTS.md",
            "docs/opencode-rules.md",
            "docs/agent-guidance.md",
        ):
            with self.subTest(path=path):
                files = clean_files()
                files[path] += "\nThe plugin is `opencode-rules@2.x` here.\n"
                findings = check_repo(self.repo(files))
                self.assert_finding(findings, "error", path, "opencode-rules@2.x")
                self.assertEqual(len(findings), 1, findings)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""The veles half of the agent-file check.

The agent harness lint (`node .agents/harness/instruction-files/cli.mjs lint`, configured in
`.agents/harness.json`) owns the caps, notices, node files and map, legacy files, `.agents/rules/` and
the `.claude/` links. This script checks what only veles has: the component overrides, the command-table
drift check (`verify_table.py`), the documented OpenSpec skill set, `.claude/settings.json` as a regular
file, `opencode.json`, `.github/CODEOWNERS` and the `opencode-rules` mentions; and, for the hooked-rules
engine, the hooked rules and their pointer block, the stop-predicate registry, the delivery budget and the
hook wiring. Stdlib only; Python 3.8 compatible; run from the `docs / agent-files` CI check.
"""
import argparse
import collections
import importlib.util
import json
import os
import re
import subprocess
import sys

import verify_table

Finding = collections.namedtuple("Finding", "severity path message")

NODE_FILES = (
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

# Nested files that deliberately own the whole folder and so need no component override.
NESTED_EXCLUSIVE_DOCS = ("docs/AGENTS.md", "native-bridge/AGENTS.md")

ROOT_AGENTS = "AGENTS.md"
COMPONENTS_JSON = ".github/components.json"

SKILLS_DIR = ".agents/skills"
SKILLS_MARKER = ".openspec-target"
SETTINGS_JSON = ".claude/settings.json"
DOCUMENTED_SKILLS = "docs/openspec-skills.md"

OPENCODE_JSON = "opencode.json"
OPENCODE_KEYS = ("$schema", "plugins")
PLUGIN_NAME = "opencode-rules"
PLUGIN_OPTION_DIRS = "additionalRuleDirectories"
# The one local plugin entry (a directory path string, per the hooked-rule-delivery spike) and its file.
LOCAL_PLUGIN = "./scripts/opencode-hooked-rules"
LOCAL_PLUGIN_INDEX = "scripts/opencode-hooked-rules/index.js"
# The agent harness hook runtime's OpenCode plugin, which runs the verify gate.
RUNTIME_PLUGIN = "./.agents/harness/hook-runtime/opencode"
RUNTIME_PLUGIN_INDEX = ".agents/harness/hook-runtime/opencode/index.mjs"
LOCAL_PLUGINS = ((LOCAL_PLUGIN, LOCAL_PLUGIN_INDEX), (RUNTIME_PLUGIN, RUNTIME_PLUGIN_INDEX))

CODEOWNERS = ".github/CODEOWNERS"
CODEOWNER_PATTERNS = (
    "/opencode.json",
    "/.claude/",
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
CODEOWNER_MCP_PATTERN = "/.mcp.json"
MCP_JSON = ".mcp.json"
# One representative path per required pattern, used to apply GitHub's last-match rule.
CODEOWNER_SAMPLE_PATHS = (
    ("/opencode.json", "opencode.json"),
    ("/.claude/", ".claude/settings.json"),
    ("/.agents/", ".agents/hooked-rules/repo-commit-types.md"),
    ("**/AGENTS.md", "android/AGENTS.md"),
    ("**/AGENTS.md", "native-bridge/host/AGENTS.md"),
    ("/docs/superspec-workflow.md", "docs/superspec-workflow.md"),
    ("/docs/agent-guidance.md", "docs/agent-guidance.md"),
    ("/docs/openspec-workflow.md", "docs/openspec-workflow.md"),
    ("/docs/opencode-rules.md", "docs/opencode-rules.md"),
    ("/openspec/config.yaml", "openspec/config.yaml"),
    ("/openspec/schemas/", "openspec/schemas/superspec/schema.yaml"),
    ("/scripts/agent_rules.py", "scripts/agent_rules.py"),
    ("/scripts/opencode-hooked-rules/", "scripts/opencode-hooked-rules/index.js"),
)

# The Claude Code hooks that deliver the hooked rules: event -> expected matcher (None: no
# `matcher` key). Each of these events holds the engine entry, with exactly one command, then the
# agent harness hook runtime's entry. Any other key on a command (`async`, `onFailure`, `if`,
# `shell`, ...) or on an entry could change how or whether the hook runs, so only these keys are
# allowed.
CLAUDE_HOOK_COMMAND = 'python3 -I "$CLAUDE_PROJECT_DIR/scripts/agent_rules.py" hook --format claude'
CLAUDE_HOOK_TIMEOUT = 5
# The agent harness hook runtime (`.agents/harness/hook-runtime/`, installed by the
# `agent-harness-hook-runtime` skill) runs the verify gate. Its entry has no matcher and one
# command; the timeouts are the ones its `install` writes. The events it alone hooks hold only it.
RUNTIME_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.agents/harness/hook-runtime/claude.mjs"'
RUNTIME_FILE = ".agents/harness/hook-runtime/claude.mjs"
RUNTIME_HOOKS = (
    ("PreToolUse", 30),
    ("PostToolUse", 1800),
    ("PostToolUseFailure", 1800),
    ("UserPromptSubmit", 10),
    ("Stop", 1800),
    ("SubagentStop", 1800),
    ("PreCompact", 10),
    ("SessionStart", 10),
)
CLAUDE_HOOK_COMMAND_KEYS = ("type", "command", "timeout")
CLAUDE_HOOK_ENTRY_KEYS = ("matcher", "hooks")
CLAUDE_HOOKS = (
    ("PreToolUse", "Bash"),
    ("PostToolUse", "Bash|Skill|Read"),
    ("UserPromptSubmit", None),
    ("PreCompact", None),
    ("Stop", None),
)

PLUGIN_MENTION_FILES = (ROOT_AGENTS, "CONTRIBUTING.md")
PLUGIN_RANGE_DOCS = (
    ROOT_AGENTS,
    "CONTRIBUTING.md",
    "docs/AGENTS.md",
    "docs/opencode-rules.md",
    "docs/agent-guidance.md",
)
PLUGIN_RANGE_RE = re.compile(r"opencode-rules@[^\s`\"'<>()\[\],;]+")

RULES_DIR = ".agents/rules"
# Hook-delivered rules are parsed by the engine itself, imported by path from the checked root, so
# a rule that passes this check also parses at runtime. The names the checker needs from it:
HOOKED_RULES_DIR = ".agents/hooked-rules"
ENGINE_FILE = "scripts/agent_rules.py"
ENGINE_NAMES = (
    "RULES_DIR",
    "RuleError",
    "parse_rule",
    "load_rules",
    "render_pointer_block",
    "_locate_block",
    "_normalise",
    "STOP_PREDICATES",
    "Event",
    "STOP_LINE",
    "CONTEXT_CAP",
    "RULE_SEPARATOR",
    "rule_text",
    "_moment_rules",
)
POINTER_BEGIN = "<!-- hooked-rules:begin -->"
POINTER_END = "<!-- hooked-rules:end -->"
POINTERS_COMMAND = "python3 -I scripts/agent_rules.py pointers --write"
# The commands the delivery budget covers; every rule the engine matches for one of them, joined
# with the runtime separator, must fit under `CONTEXT_CAP` bytes.
BUDGET_COMMANDS = tuple(
    "openspec instructions %s" % artifact
    for artifact in (
        "brainstorm",
        "proposal",
        "design",
        "specs",
        "tasks",
        "plan",
        "apply",
        "verify",
        "finalize",
    )
) + (
    "openspec new change x",
    "openspec instructions verify && openspec instructions finalize",
)

# Scope -> folder pattern. `repo` rules are always on and so have no pattern.
SCOPES = (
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

# Exact `global-overrides` targets from the change's Global Constraints. Only entries present
# in the component map are compared: a missing entry is `_check_overrides`'s own finding.
OVERRIDE_TARGETS = dict(
    (path, ("docs",))
    for path in NODE_FILES
    if path not in NESTED_EXCLUSIVE_DOCS and path != "native-bridge/host/AGENTS.md"
)
OVERRIDE_TARGETS.update(
    {
        "native-bridge/host/AGENTS.md": ("docs", "native-host"),
        ".github/CODEOWNERS": ("docs",),
        ".github/components.json": ("tooling", "docs"),
        ".github/workflows/check-docs.yml": ("docs", "tooling"),
        "scripts/verify-commands.json": ("docs", "tooling"),
    }
)

# The documented-skill and semver grammars are deliberately small and explicit.
SKILL_BULLET_RE = re.compile(r"^[-*]\s+(.*)$")
SKILL_NAME_RE = re.compile(r"^`([^`]+)`$")
DIGITS_RE = re.compile(r"^[0-9]+$")
DIST_TAG_RE = re.compile(r"^[A-Za-z][A-Za-z0-9._-]*$")
WILDCARD_PARTS = ("x", "X", "*")
OPERATORS = (">=", "<=", ">", "<", "=", "^", "~")
SUPPORTED_LOW = (2, 0, 0)
SUPPORTED_HIGH = (3, 0, 0)

def _git(root, *args):
    """Run a git query in ``root`` and return its stdout decoded as text."""
    result = subprocess.run(
        ["git"] + list(args),
        cwd=root,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if result.returncode != 0:
        raise RuntimeError(
            "git %s failed in %s: %s"
            % (" ".join(args), root, result.stderr.decode("utf-8", "replace").strip())
        )
    return result.stdout.decode("utf-8", "surrogateescape")


def list_files(root):
    """Tracked and untracked-but-not-ignored paths, without directory entries.

    ``-z`` keeps git from quoting non-ASCII or Windows paths; entries ending in ``/``
    are nested git worktrees, not files.
    """
    raw = _git(root, "ls-files", "-z", "-co", "--exclude-standard")
    return [path for path in raw.split("\0") if path and not path.endswith("/")]


def index_entries(root):
    """Map of tracked path -> ``(index mode, blob sha)``, for example ``("120000", …)``."""
    entries = {}
    for entry in _git(root, "ls-files", "-s", "-z").split("\0"):
        if not entry:
            continue
        meta, _, path = entry.partition("\t")
        fields = meta.split()
        if path and len(fields) >= 2:
            entries[path] = (fields[0], fields[1])
    return entries


def tracked_modes(root):
    """Map of tracked path -> index mode, for example ``120000`` for a symlink."""
    return {path: entry[0] for path, entry in index_entries(root).items()}


def _read_text(root, path):
    """Normalised file text, or None when the file cannot be read (CRLF becomes LF)."""
    try:
        with open(
            os.path.join(root, path),
            "r",
            encoding="utf-8",
            errors="surrogateescape",
            newline="",
        ) as handle:
            return handle.read().replace("\r\n", "\n")
    except (IOError, OSError):
        return None


def _global_overrides(root):
    """``global-overrides`` from the component map, or (None, problem description)."""
    text = _read_text(root, COMPONENTS_JSON)
    if text is None:
        return None, "cannot be read"
    try:
        data = json.loads(text)
    except ValueError as error:
        return None, "is not valid JSON (%s)" % error
    overrides = data.get("global-overrides") if isinstance(data, dict) else None
    if not isinstance(overrides, dict):
        return None, "has no global-overrides object"
    return overrides, None


def _check_overrides(root, tracked_nested):
    overrides, problem = _global_overrides(root)
    findings = []
    if problem is not None:
        findings.append(Finding("error", COMPONENTS_JSON, problem))
        overrides = {}
    required = set(OVERRIDE_TARGETS)
    required.update(
        path for path in tracked_nested if path not in NESTED_EXCLUSIVE_DOCS
    )
    for path in sorted(required):
        if path not in overrides:
            findings.append(
                Finding(
                    "error",
                    path,
                    "has no entry in .github/components.json global-overrides",
                )
            )
    for path in sorted(OVERRIDE_TARGETS):
        if path not in overrides:
            continue
        value = overrides[path]
        expected = OVERRIDE_TARGETS[path]
        if (
            not isinstance(value, list)
            or len(value) != len(expected)
            or not all(isinstance(item, str) for item in value)
            or sorted(value) != sorted(expected)
        ):
            findings.append(
                Finding(
                    "error",
                    path,
                    "maps to %s in .github/components.json global-overrides; expected exactly %s"
                    % (json.dumps(value), json.dumps(sorted(expected))),
                )
            )
    return findings


def _scope_for(name):
    """The longest known scope that prefixes ``name`` followed by ``-``, or None.

    Longest-match, never ``split("-", 1)``: ``web-extension-x`` is a ``web-extension`` rule and
    ``host-x`` is a ``host`` rule, not a ``repo`` or ``native`` one.
    """
    candidates = [scope for scope in SCOPES if name.startswith(scope + "-")]
    if not candidates:
        return None
    return max(candidates, key=len)


class _EngineError(Exception):
    """The engine at ``<root>/scripts/agent_rules.py`` is missing or cannot be imported."""


def _load_engine(root):
    """Import ``<root>/scripts/agent_rules.py`` by path, or raise ``_EngineError``."""
    path = os.path.join(root, *ENGINE_FILE.split("/"))
    if not os.path.isfile(path):
        raise _EngineError("is missing")
    try:
        spec = importlib.util.spec_from_file_location("veles_checked_agent_rules", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    except BaseException as error:  # SyntaxError, ImportError, SystemExit, ...: never crash
        if isinstance(error, KeyboardInterrupt):
            raise
        raise _EngineError("raised %s: %s" % (type(error).__name__, error))
    missing = [name for name in ENGINE_NAMES if not hasattr(module, name)]
    if missing:
        raise _EngineError("lacks %s" % ", ".join(missing))
    if module.RULES_DIR != HOOKED_RULES_DIR:
        raise _EngineError("reads rules from %r, not %r" % (module.RULES_DIR, HOOKED_RULES_DIR))
    return module


def _engine_finding(error):
    return Finding(
        "error",
        ENGINE_FILE,
        "cannot be imported to parse `%s/` (%s)" % (HOOKED_RULES_DIR, " ".join(str(error).split())),
    )


def _hooked_paths(files):
    return sorted(path for path in files if path.startswith(HOOKED_RULES_DIR + "/"))


def _hooked_name_findings(files):
    """Name and file-type findings for listed `.agents/hooked-rules/` paths, and the candidates."""
    findings = []
    candidates = []
    for path in _hooked_paths(files):
        relative = path[len(HOOKED_RULES_DIR) + 1:]
        if "/" in relative:
            findings.append(
                Finding("error", path, "is in a subdirectory; `%s/` is flat" % HOOKED_RULES_DIR)
            )
            continue
        if not relative.endswith(".md"):
            findings.append(
                Finding("error", path, "does not end with `.md`; name rules `<scope>-<topic>.md`")
            )
            continue
        name = relative[:-len(".md")]
        scope = _scope_for(name)
        if scope is None:
            findings.append(
                Finding("error", path, "has no known scope; name rules `<scope>-<topic>.md`")
            )
            continue
        if not name[len(scope) + 1:]:
            findings.append(
                Finding("error", path, "has an empty topic; name rules `<scope>-<topic>.md`")
            )
            continue
        candidates.append((path, relative))
    return findings, candidates


def _has_marker(text):
    """Whether either pointer-block marker is a line of ``text``."""
    return any(
        line.strip() in (POINTER_BEGIN, POINTER_END)
        for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    )


def _hooked_files_on_disk(root):
    directory = os.path.join(root, *HOOKED_RULES_DIR.split("/"))
    for _, _, names in os.walk(directory):
        if names:
            return True
    return False


def _check_hooked(root, files):
    """``(rule findings, pointer findings)`` for the hooked rules and the root pointer block.

    The engine is needed when the root AGENTS.md has a pointer marker or `.agents/hooked-rules/`
    holds any file (listed or on disk); then a missing or unimportable engine is one finding.
    Errors the runtime loader reports for paths the per-file checks did not already report are
    added once per path. The pointer block is compared only when every rule loads.
    """
    rule_findings, candidates = _hooked_name_findings(files)
    try:
        with open(os.path.join(root, ROOT_AGENTS), "rb") as handle:
            data = handle.read()
    except (IOError, OSError):
        data = None
    raw = None
    if data is not None:
        try:
            raw = data.decode("utf-8")
        except UnicodeDecodeError:
            raw = None  # the pointer comparison needs valid text; marker detection does not
    # The ASCII markers are detected on a lenient decoding, so a damaged byte elsewhere in the
    # file cannot hide a retained marker line.
    needed = bool(_hooked_paths(files)) or _hooked_files_on_disk(root) or (
        data is not None and _has_marker(data.decode("utf-8", "replace"))
    )
    if not needed:
        return rule_findings, []
    try:
        engine = _load_engine(root)
    except _EngineError as error:
        return rule_findings + [_engine_finding(error)], []
    for path, relative in candidates:
        full = os.path.join(root, path)
        if os.path.islink(full) or not os.path.isfile(full):
            rule_findings.append(
                Finding("error", path, "is a symlink or not a regular file; hooked rules are plain files")
            )
            continue
        try:
            with open(full, "rb") as handle:
                text = handle.read().decode("utf-8")
        except UnicodeDecodeError as error:
            rule_findings.append(Finding("error", path, "is not valid UTF-8 (%s)" % error))
            continue
        except (IOError, OSError):
            rule_findings.append(Finding("error", path, "cannot be read"))
            continue
        try:
            engine.parse_rule(relative, text)
        except engine.RuleError as error:
            if _stop_predicate_error(str(error)):
                continue  # `check_stop_predicates` reports it once, with the registry
            rule_findings.append(Finding("error", path, "is not a valid hooked rule: %s" % error))
    rules, errors = engine.load_rules(root)
    reported = set(finding.path for finding in rule_findings)
    for path, message in errors:
        if _stop_predicate_error(message):
            continue  # `check_stop_predicates` reports it once, with the registry
        if path not in reported:
            reported.add(path)
            rule_findings.append(
                Finding("error", path, "is rejected by the hooked-rule loader: %s" % message)
            )
    if errors or raw is None:
        return rule_findings, []
    return rule_findings, _pointer_findings(engine, raw, rules)


def _pointer_findings(engine, raw, rules):
    fix = "run `%s`" % POINTERS_COMMAND
    try:
        location = engine._locate_block(raw)
        block = engine.render_pointer_block(rules)
    except engine.RuleError as error:
        return [Finding("error", ROOT_AGENTS, "has a malformed pointer block: %s; %s" % (error, fix))]
    if location is None:
        if not rules:
            return []
        return [Finding("error", ROOT_AGENTS, "has no hooked-rules pointer block; %s" % fix)]
    if not location.heading_ok:
        return [
            Finding(
                "error",
                ROOT_AGENTS,
                "lacks the `## Hook-delivered rules` heading before the pointer block; %s" % fix,
            )
        ]
    if engine._normalise(raw[location.begin:location.end]) != block:
        return [Finding("error", ROOT_AGENTS, "has a stale hooked-rules pointer block; %s" % fix)]
    return []


def check_hooked_rules(root, files):
    """Check `.agents/hooked-rules/`: flat `<scope>-<topic>.md` regular files the engine parses.

    The format, the 4,096-byte body cap and regex validity are the engine's own `parse_rule`
    errors, plus any file the runtime loader rejects. The `.agents/rules/` frontmatter, size and
    listing checks do not apply here. A missing or unimportable engine is reported here.
    """
    return _check_hooked(root, files)[0]


def check_pointer_block(root, files=None):
    """Check the root AGENTS.md pointer block against the engine's rendering of the rules.

    Silent when there are no hooked rules and no block; engine and rule failures belong to
    `check_hooked_rules`, which is why this check is silent when a rule does not load.
    """
    return _check_hooked(root, list_files(root) if files is None else files)[1]


# The engine's `RuleError` for a `stops` name outside its registry; `check_stop_predicates` owns it.
STOP_PREDICATE_ERROR = "unknown stop predicate"


def _stop_predicate_error(message):
    return message.startswith(STOP_PREDICATE_ERROR)


def check_stop_predicates(root):
    """Check that every hooked rule's `stops` name is in the engine's predicate registry.

    The engine's `parse_rule` rejects a rule naming an unknown predicate, so the loader reports it
    instead of returning it; this check reads those errors, names the registry and owns the finding
    (`_check_hooked` does not repeat it). A missing engine is `check_hooked_rules`'s finding, so this
    check is silent then.
    """
    try:
        engine = _load_engine(root)
    except _EngineError:
        return []
    _, errors = engine.load_rules(root)
    known = ", ".join("`%s`" % name for name in engine.STOP_PREDICATES)
    return [
        Finding(
            "error",
            path,
            "names a stop predicate outside the engine registry (%s): %s" % (known, message),
        )
        for path, message in errors
        if _stop_predicate_error(message)
    ]


def _budget_event(engine, skill=None, command=None):
    """A synthetic moment event: a Skill call, or a Bash call the host recorded as successful."""
    if skill is not None:
        return engine.Event(
            "tool-after", "budget", None, "", "Skill", None, None, skill, None, None, None, None
        )
    return engine.Event(
        "tool-after", "budget", None, "", "Bash", command, True, None, None, None, None, None
    )


def _budget_size(engine, prefix, rules):
    """The UTF-8 bytes of ``prefix`` and every rule's text, joined with the runtime separator."""
    parts = [engine.rule_text(rule.body) for rule in rules]
    text = prefix
    if parts:
        text += (engine.RULE_SEPARATOR if prefix else "") + engine.RULE_SEPARATOR.join(parts)
    return len(text.encode("utf-8", "surrogatepass"))


def _budget_findings(engine, rules):
    """One finding per listed trigger whose joined text is over `CONTEXT_CAP` bytes."""
    triggers = []
    skills = sorted(set(skill for rule in rules for skill in rule.skills))
    for skill in skills:
        event = _budget_event(engine, skill=skill)
        matched = [rule for rule, _ in engine._moment_rules(rules, event)]
        triggers.append(("skill:" + skill, "", matched))
    for command in BUDGET_COMMANDS:
        event = _budget_event(engine, command=command)
        matched = [rule for rule, _ in engine._moment_rules(rules, event)]
        triggers.append(("command:" + command, "", matched))
    # The stop gate prefixes the engine line carrying the change name it names; the longest valid
    # name is 64 characters, so the worst case is what the budget must count.
    line = engine.STOP_LINE.format(name="x" * 64)
    for predicate in engine.STOP_PREDICATES:
        matched = [rule for rule in rules if predicate in rule.stops]
        triggers.append(("stop:" + predicate, line, matched))
    findings = []
    budget = "{:,}".format(engine.CONTEXT_CAP)
    for trigger, prefix, matched in triggers:
        size = _budget_size(engine, prefix, matched)
        if size <= engine.CONTEXT_CAP:
            continue
        names = ", ".join(
            "`%s`" % rule.name for rule in sorted(matched, key=lambda rule: rule.name)
        )
        findings.append(
            Finding(
                "error",
                HOOKED_RULES_DIR,
                "trigger `%s` delivers %s bytes, over the %s-byte delivery budget, from %s"
                % (trigger, "{:,}".format(size), budget, names),
            )
        )
    return findings


def check_budget(root):
    """Check every listed trigger against the 9,000-byte delivery budget the runtime enforces.

    Each trigger is the moment the runtime sees: a Skill call per listed skill, a successful Bash
    call per listed command, and the stop line followed by the rules naming each predicate. The rules
    the engine's own `_moment_rules` selects are joined with the runtime separator, so the check and
    the runtime count the same bytes and a total of exactly `CONTEXT_CAP` passes. A rule that does not
    load, like a missing engine, is `check_hooked_rules`'s finding, so this check is silent then.
    """
    try:
        engine = _load_engine(root)
    except _EngineError:
        return []
    rules, errors = engine.load_rules(root)
    if errors:
        return []
    return _budget_findings(engine, rules)


def parse_documented_skills(text):
    """Skill names from the bullets under the `## OpenSpec skills` heading of `docs/openspec-skills.md`.

    Bullets are backticked names (``- `openspec-propose```); a bullet without backticks uses
    its first token. The section ends at the next level-two heading, and a missing section
    parses to an empty tuple rather than raising.
    """
    names = []
    in_section = False
    normal = text.replace("\r\n", "\n").replace("\r", "\n")
    for line in normal.split("\n"):
        if line.strip() == "## OpenSpec skills":
            in_section = True
            continue
        if not in_section:
            continue
        if line.startswith("## "):
            break
        match = SKILL_BULLET_RE.match(line.strip())
        if match is None:
            continue
        item = match.group(1).strip()
        if not item:
            continue
        wrapped = SKILL_NAME_RE.match(item)
        names.append(wrapped.group(1) if wrapped else item.split()[0])
    return tuple(names)


def _skill_names(files):
    """Top-level `openspec-*` and other skill directories in `.agents/skills/`."""
    names = set()
    prefix = SKILLS_DIR + "/"
    for path in files:
        if not path.startswith(prefix):
            continue
        name = path[len(prefix):].split("/", 1)[0]
        if name and name != SKILLS_MARKER:
            names.add(name)
    return sorted(names)


def check_settings_file(root):
    """`.claude/settings.json` is a regular file, in the index and in the worktree."""
    entry = index_entries(root).get(SETTINGS_JSON)
    if os.path.islink(os.path.join(root, SETTINGS_JSON)) or (entry and entry[0] == "120000"):
        return [Finding("error", SETTINGS_JSON, "must not be a symlink; keep it a regular file")]
    return []


def check_documented_skills(root, files):
    """The `openspec-*` skills equal the list in `docs/openspec-skills.md`."""
    text = _read_text(root, DOCUMENTED_SKILLS)
    if text is None:
        return [
            Finding(
                "error",
                DOCUMENTED_SKILLS,
                "is missing; it holds the expected OpenSpec skill list",
            )
        ]
    documented = set(parse_documented_skills(text))
    present = set(name for name in _skill_names(files) if name.startswith("openspec-"))
    findings = [
        Finding(
            "error",
            SKILLS_DIR + "/" + name,
            "is listed under `## OpenSpec skills` in docs/openspec-skills.md but is "
            "missing from .agents/skills",
        )
        for name in sorted(documented - present)
    ]
    findings.extend(
        Finding(
            "error",
            SKILLS_DIR + "/" + name,
            "is not listed under `## OpenSpec skills` in docs/openspec-skills.md",
        )
        for name in sorted(present - documented)
    )
    return findings


def _bump(parts, index):
    """The version just after `parts` when its component at `index` is incremented."""
    values = list(parts)
    values[index] += 1
    for later in range(index + 1, 3):
        values[later] = 0
    return tuple(values)


def _version(text):
    """``(parts, specified, wildcard)`` for a version token, or None outside the grammar."""
    bits = text.split(".")
    if not 1 <= len(bits) <= 3:
        return None
    parts = []
    specified = 0
    wildcard = False
    for bit in bits:
        if bit in WILDCARD_PARTS:
            wildcard = True
            parts.append(0)
            continue
        if wildcard or DIGITS_RE.match(bit) is None:
            return None
        parts.append(int(bit))
        specified += 1
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts), specified, wildcard


def _next_patch(parts):
    """The smallest stable version above `parts`: the exclusive lower bound made inclusive."""
    return (parts[0], parts[1], parts[2] + 1)


def _previous_patch(parts):
    """The largest stable version below `parts`, as an exclusive upper bound made inclusive.

    For an `x.y.0` boundary no largest stable version exists (the patch is unbounded), so the
    discrete predecessor `x.y.-1` stands in: it compares below every real `x.y.*` version and
    above every earlier minor, which is all the boundary and singleton checks need.
    """
    return (parts[0], parts[1], parts[2] - 1)


def _semver_problem(spec):
    """Why `spec` is not a range inside `>=2.0.0 <3`, or None when it is.

    Uses npm's comparator-set semantics: whitespace around an operator is ignored, and a
    partial version in an inequality comparator covers the whole next component
    (`>1` is `>=2.0.0`, `>1.2` is `>=1.3.0`, `<2` is `<2.0.0`, `<=2.1` is `<=2.1.x`).
    Caret, tilde and wildcards keep their npm intervals.

    Each comparator contributes a lower and an upper bound with its inclusivity. The strictest
    bounds are combined, then normalized to the smallest and largest stable version the range
    admits (exclusive lower becomes the next patch, exclusive upper the previous patch). The
    range is accepted only when both bounds exist, the smallest is not above the largest, the
    two are not the same version (a singleton is a disguised pin) and both lie inside
    `[2.0.0, 3.0.0)`.
    """
    text = spec.strip()
    if not text:
        return "has no version constraint"
    if "||" in text:
        return "uses `||`; a single range is required"
    if text in WILDCARD_PARTS:
        return "`%s` is unbounded; it admits versions outside the supported 2.x range" % text
    if len(text) > 1 and text[0] == "v" and DIGITS_RE.match(text[1]):
        return "uses a `v` prefix; write the range without it"
    if DIST_TAG_RE.match(text):
        return "`%s` is a dist-tag, not a semver range" % text

    text = re.sub(r"(>=|<=|>|<|=|\^|~)\s+", r"\1", text)
    lower = None  # (version, inclusive)
    upper = None
    for token in text.split():
        operator = ""
        body = token
        for candidate in OPERATORS:
            if token.startswith(candidate):
                operator = candidate
                body = token[len(candidate):]
                break
        parsed = _version(body)
        if parsed is None:
            return "`%s` is not a semver range" % token
        parts, specified, wildcard = parsed
        if specified == 0:
            return "`%s` is unbounded; it admits versions outside the supported 2.x range" % token
        full = specified == 3 and not wildcard
        if operator in ("", "="):
            token_lower = (parts, True)
            token_upper = (parts, True) if full else (_bump(parts, specified - 1), False)
        elif operator == "^":
            token_lower = (parts, True)
            if parts[0] > 0:
                token_upper = (_bump(parts, 0), False)
            elif parts[1] > 0:
                token_upper = (_bump(parts, 1), False)
            else:
                token_upper = (_bump(parts, 2), False)
        elif operator == "~":
            token_lower = (parts, True)
            token_upper = (_bump(parts, 0 if specified == 1 else 1), False)
        elif operator == ">=":
            token_lower = (parts, True)
            token_upper = None
        elif operator == ">":
            # npm's partial comparator: `>1` is `>=2.0.0`, `>1.2` is `>=1.3.0`; a full
            # version stays exclusive (`>2.1.0` does not admit 2.1.0).
            if full:
                token_lower = (parts, False)
            else:
                token_lower = (_bump(parts, specified - 1), True)
            token_upper = None
        elif operator == "<":
            # Partial versions zero-fill, so `<2` is already `<2.0.0`.
            token_lower = None
            token_upper = (parts, False)
        else:  # "<="
            token_lower = None
            if full:
                token_upper = (parts, True)
            else:
                # The inclusive end of a partial version is the next component's start.
                token_upper = (_bump(parts, specified - 1), False)
        if token_lower is not None:
            # At the same version an exclusive bound is stricter than an inclusive one.
            if lower is None or (token_lower[0], not token_lower[1]) > (
                lower[0],
                not lower[1],
            ):
                lower = token_lower
        if token_upper is not None:
            # At the same version an exclusive bound is stricter than an inclusive one.
            if upper is None or (token_upper[0], token_upper[1]) < (upper[0], upper[1]):
                upper = token_upper

    if lower is None:
        return "admits versions below 2.0.0"
    smallest = lower[0] if lower[1] else _next_patch(lower[0])
    if upper is None:
        return "has no upper bound; it admits 3.0.0 and above"
    largest = upper[0] if upper[1] else _previous_patch(upper[0])
    if smallest > largest:
        return "admits no version"
    if smallest == largest:
        return "is an exact pin; use a range"
    if smallest < SUPPORTED_LOW:
        return "admits versions below 2.0.0"
    if largest >= SUPPORTED_HIGH:
        return "admits 3.0.0 and above"
    return None


def _check_opencode_package(package):
    """One plugin package string: `opencode-rules` plus a range inside `>=2.0.0 <3`."""
    name, separator, spec = package.partition("@")
    if not separator:
        return [
            Finding(
                "error",
                OPENCODE_JSON,
                "plugin `%s` has no version constraint; pin `%s` to a supported range"
                % (package, PLUGIN_NAME),
            )
        ]
    if name != PLUGIN_NAME:
        return [Finding("error", OPENCODE_JSON, "plugin `%s` is not `%s`" % (name, PLUGIN_NAME))]
    problem = _semver_problem(spec)
    if problem is None:
        return []
    return [
        Finding(
            "error",
            OPENCODE_JSON,
            "plugin `%s` is not a supported range: %s" % (package, problem),
        )
    ]


def _check_pinned_plugin(plugin):
    """The `opencode-rules` object entry: a pinned package and the rule directory option."""
    findings = []
    package = plugin.get("package")
    if not isinstance(package, str):
        findings.append(Finding("error", OPENCODE_JSON, "plugin entry has no `package` string"))
    else:
        findings.extend(_check_opencode_package(package))
    options = plugin.get("options")
    directories = options.get(PLUGIN_OPTION_DIRS) if isinstance(options, dict) else None
    if not isinstance(directories, list) or RULES_DIR not in directories:
        findings.append(
            Finding(
                "error",
                OPENCODE_JSON,
                "`options.%s` must contain `%s`" % (PLUGIN_OPTION_DIRS, RULES_DIR),
            )
        )
    return findings


def check_opencode(root):
    """Check `opencode.json`: only `$schema`/`plugins`, and exactly three plugin entries.

    The allow-list is the pinned `opencode-rules` object (with the rule directory), the local
    hooked-rules plugin as the string `LOCAL_PLUGIN`, whose directory must hold an `index.js`, and
    the hook runtime plugin as the string `RUNTIME_PLUGIN`, whose directory must hold an `index.mjs`.
    """
    text = _read_text(root, OPENCODE_JSON)
    if text is None:
        return [Finding("error", OPENCODE_JSON, "is missing")]
    try:
        data = json.loads(text)
    except ValueError as error:
        return [Finding("error", OPENCODE_JSON, "is not valid JSON (%s)" % error)]
    if not isinstance(data, dict):
        return [Finding("error", OPENCODE_JSON, "must be a JSON object")]

    findings = []
    for key in sorted(data):
        if key not in OPENCODE_KEYS:
            findings.append(
                Finding(
                    "error",
                    OPENCODE_JSON,
                    "has unexpected key `%s`; only `$schema` and `plugins` are allowed" % key,
                )
            )
    plugins = data.get("plugins")
    if not isinstance(plugins, list):
        findings.append(Finding("error", OPENCODE_JSON, "has no `plugins` list"))
        return findings
    if len(plugins) != 3:
        findings.append(
            Finding(
                "error",
                OPENCODE_JSON,
                "declares %d plugins; exactly three entries are required: the `%s` object and "
                "the local `%s` and `%s` strings"
                % (len(plugins), PLUGIN_NAME, LOCAL_PLUGIN, RUNTIME_PLUGIN),
            )
        )
        return findings

    objects = [plugin for plugin in plugins if isinstance(plugin, dict)]
    local_names = [name for name, _ in LOCAL_PLUGINS]
    for plugin in plugins:
        if isinstance(plugin, dict):
            continue
        if not isinstance(plugin, str):
            findings.append(
                Finding("error", OPENCODE_JSON, "plugin entry must be a JSON string or object")
            )
        elif plugin not in local_names:
            findings.append(
                Finding(
                    "error",
                    OPENCODE_JSON,
                    "plugin string `%s` is not `%s` or `%s`" % (plugin, LOCAL_PLUGIN, RUNTIME_PLUGIN),
                )
            )
    if objects:
        findings.extend(_check_pinned_plugin(objects[0]))
    else:
        findings.append(Finding("error", OPENCODE_JSON, "has no `%s` entry" % PLUGIN_NAME))
    if len(objects) > 1:
        findings.append(
            Finding(
                "error",
                OPENCODE_JSON,
                "has a second `%s` entry; only one object entry is allowed" % PLUGIN_NAME,
            )
        )
    for name, index in LOCAL_PLUGINS:
        count = plugins.count(name)
        if count > 1:
            findings.append(
                Finding(
                    "error",
                    OPENCODE_JSON,
                    "local plugin `%s` is declared %d times; declare it once" % (name, count),
                )
            )
        elif count == 0:
            findings.append(Finding("error", OPENCODE_JSON, "has no local plugin `%s`" % name))
        if count and not os.path.isfile(os.path.join(root, *index.split("/"))):
            findings.append(
                Finding(
                    "error",
                    OPENCODE_JSON,
                    "local plugin `%s` has no `%s` (expected `%s`)"
                    % (name, index.rsplit("/", 1)[1], index),
                )
            )
    return findings


def _codeowners_rules(text):
    """``(pattern, owner tokens)`` for each `.github/CODEOWNERS` rule line, comments ignored."""
    rules = []
    normal = text.replace("\r\n", "\n").replace("\r", "\n")
    for line in normal.split("\n"):
        fields = line.split("#", 1)[0].split()
        if not fields:
            continue
        rules.append((fields[0], fields[1:]))
    return rules


def _has_owner(owners):
    """True when a rule line assigns a reviewer (`@user`, `@org/team` or an email address)."""
    return any("@" in owner for owner in owners)


def _codeowner_glob(pattern):
    """A regex for one CODEOWNERS pattern under GitHub's last-match semantics.

    A leading `/` anchors at the repository root, a trailing `/` covers a directory and its
    contents, `**` spans any depth, `*` stays within one path segment, and an unanchored
    pattern may match at any depth. A non-wildcard pattern also covers descendants of the
    directory it names, with or without a trailing slash.
    """
    anchored = pattern.startswith("/")
    body = pattern[1:] if anchored else pattern
    directory = body.endswith("/")
    body = body.rstrip("/")
    wildcard = "*" in body or "?" in body
    translated = []
    index = 0
    while index < len(body):
        if body.startswith("**/", index):
            translated.append("(?:.*/)?")
            index += 3
        elif body.startswith("**", index):
            translated.append(".*")
            index += 2
        elif body[index] == "*":
            translated.append("[^/]*")
            index += 1
        elif body[index] == "?":
            translated.append("[^/]")
            index += 1
        else:
            translated.append(re.escape(body[index]))
            index += 1
    expression = "".join(translated)
    if not anchored:
        expression = "(?:.*/)?" + expression
    if directory or not wildcard:
        expression += "(?:/.*)?"
    return re.compile("^" + expression + "$")


def check_codeowners(root):
    """Check that `.github/CODEOWNERS` effectively covers the agent guidance and configuration.

    GitHub applies the last matching rule, so ownership is resolved per representative path
    in file order: a later ownerless line removes an earlier owner. A bare pattern with no
    owner token matches files but assigns no reviewer, so it is not coverage.
    """
    text = _read_text(root, CODEOWNERS)
    if text is None:
        return [Finding("error", CODEOWNERS, "is missing")]
    rules = _codeowners_rules(text)
    present = set(pattern.rstrip("/") for pattern, _ in rules)
    required = list(CODEOWNER_PATTERNS)
    samples = list(CODEOWNER_SAMPLE_PATHS)
    if os.path.exists(os.path.join(root, MCP_JSON)):
        required.append(CODEOWNER_MCP_PATTERN)
        samples.append((CODEOWNER_MCP_PATTERN, MCP_JSON))
    findings = []
    for pattern in required:
        if pattern.rstrip("/") not in present:
            findings.append(
                Finding("error", CODEOWNERS, "is missing the `%s` pattern" % pattern)
            )
    matchers = [(_codeowner_glob(pattern), pattern, owners) for pattern, owners in rules]
    for pattern, path in samples:
        if pattern.rstrip("/") not in present:
            continue
        owners = ()
        last_match = None
        for regex, rule_pattern, rule_owners in matchers:
            if regex.match(path):
                owners = rule_owners
                last_match = rule_pattern
        if last_match is None:
            findings.append(
                Finding(
                    "error",
                    CODEOWNERS,
                    "has no owner on the `%s` pattern for `%s`; no rule matches that path"
                    % (pattern, path),
                )
            )
        elif not _has_owner(owners):
            findings.append(
                Finding(
                    "error",
                    CODEOWNERS,
                    "has no owner on the `%s` pattern for `%s`; the last matching rule `%s` "
                    "has no owner" % (pattern, path, last_match),
                )
            )
    return findings


class _StrictJsonError(ValueError):
    """A JSON document that Python accepts but strict JSON does not."""


def _reject_json_constant(name):
    raise _StrictJsonError("has the non-JSON constant `%s`" % name)


def _strict_object(pairs):
    seen = set()
    for key, _ in pairs:
        if key in seen:
            # `ascii` keeps the message one plain-ASCII line, even for a lone-surrogate escape
            # such as "\\ud800" that a strict stdout could not encode.
            raise _StrictJsonError("has a duplicate key `%s`" % ascii(key)[1:-1])
        seen.add(key)
    return dict(pairs)


def _hook_command_findings(event, command, expected, expected_timeout, what):
    """Findings for one hook command: its type, exact text, timeout and key set."""

    def error(message):
        return [Finding("error", SETTINGS_JSON, " ".join(filter(None, ("hook", event, what, message))))]

    if not isinstance(command, dict):
        return error("command must be an object")
    findings = []
    if command.get("type") != "command":
        findings.extend(error("has type %r; expected 'command'" % (command.get("type"),)))
    if command.get("command") != expected:
        findings.extend(error("has command %r; expected %r" % (command.get("command"), expected)))
    timeout = command.get("timeout")
    if "timeout" not in command:
        findings.extend(error("has no timeout; expected %d" % expected_timeout))
    elif not isinstance(timeout, int) or isinstance(timeout, bool) or timeout != expected_timeout:
        findings.extend(error("has timeout %r; expected %d" % (timeout, expected_timeout)))
    for key in sorted(set(command) - set(CLAUDE_HOOK_COMMAND_KEYS)):
        findings.extend(
            error(
                "has unexpected key `%s`; only `type`, `command` and `timeout` are allowed"
                % ascii(key)[1:-1]
            )
        )
    return findings


def _entry_findings(event, entry, expected_matcher, command, timeout, what):
    """Findings for one matcher group: its matcher, exactly one command and its key set."""

    def error(message):
        return [Finding("error", SETTINGS_JSON, " ".join(filter(None, ("hook", event, what, message))))]

    if not isinstance(entry, dict):
        return error("entry must be an object")
    commands = entry.get("hooks")
    if not isinstance(commands, list) or len(commands) != 1:
        return error("must hold exactly one command in its entry")
    findings = []
    if expected_matcher is None:
        if "matcher" in entry:
            findings.extend(
                error("has matcher %r; expected none (no `matcher` key)" % (entry["matcher"],))
            )
    elif entry.get("matcher") != expected_matcher:
        findings.extend(
            error("has matcher %r; expected %r" % (entry.get("matcher"), expected_matcher))
        )
    findings.extend(_hook_command_findings(event, commands[0], command, timeout, what))
    for key in sorted(set(entry) - set(CLAUDE_HOOK_ENTRY_KEYS)):
        findings.extend(
            error("entry has unexpected key `%s`; only `matcher` and `hooks` are allowed" % ascii(key)[1:-1])
        )
    return findings


def _hook_findings(event, engine_matcher, runtime_timeout, entries):
    """Findings for one event's entry list in `.claude/settings.json`.

    An event of `CLAUDE_HOOKS` holds the engine entry then the hook runtime entry; an event only the
    runtime hooks holds the runtime entry alone.
    """
    expected = []
    if engine_matcher is not False:
        expected.append(("", engine_matcher, CLAUDE_HOOK_COMMAND, CLAUDE_HOOK_TIMEOUT))
    expected.append(("runtime", None, RUNTIME_COMMAND, runtime_timeout))
    shape = " then ".join("the %s entry" % (what or "engine") for what, _, _, _ in expected)
    if not isinstance(entries, list) or len(entries) != len(expected):
        count = len(entries) if isinstance(entries, list) else "no"
        return [
            Finding(
                "error",
                SETTINGS_JSON,
                "hook %s has %s entries; expected exactly %d: %s"
                % (event, count, len(expected), shape),
            )
        ]
    findings = []
    for entry, (what, matcher, command, timeout) in zip(entries, expected):
        findings.extend(_entry_findings(event, entry, matcher, command, timeout, what))
    return findings


def check_claude_hooks(root):
    """Check that `.claude/settings.json` wires the hooked-rule engine and the hook runtime.

    Each of the five engine events holds two entries: the engine entry, with exactly one command,
    the engine's `hook` subcommand, its matcher (or none) and a 5-second timeout; then the agent
    harness hook runtime entry, with no matcher, exactly one command and the timeout its `install`
    writes. The three events only the runtime hooks (`PostToolUseFailure`, `SubagentStop`,
    `SessionStart`) hold the runtime entry alone, so the engine never runs at a subagent stop. No
    other key is allowed on an entry or a command. `disableAllHooks` must not be set to a true
    value, and the engine and the runtime the hooks run must exist. Whether the engine may ever
    answer `allow` is a property of the engine, tested there, not here. A repository with these
    hooks and no hooked rule is valid: the engine passes silently.
    """
    if os.path.islink(os.path.join(root, SETTINGS_JSON)):
        return []  # `check_links` reports the symlink; a dangling target is not a second error
    try:
        with open(os.path.join(root, SETTINGS_JSON), "rb") as handle:
            raw = handle.read()
    except (IOError, OSError):
        return [Finding("error", SETTINGS_JSON, "is missing")]
    # Claude Code may reject a file the lenient reader accepts and then load no hooks at all, so
    # this file is read strictly: UTF-8 only, no NaN/Infinity constants, no duplicate members.
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        return [Finding("error", SETTINGS_JSON, "is not valid UTF-8 (%s)" % error)]
    try:
        data = json.loads(
            text, parse_constant=_reject_json_constant, object_pairs_hook=_strict_object
        )
    except _StrictJsonError as error:
        return [Finding("error", SETTINGS_JSON, str(error))]
    except ValueError as error:
        return [Finding("error", SETTINGS_JSON, "is not valid JSON (%s)" % error)]
    if not isinstance(data, dict):
        return [Finding("error", SETTINGS_JSON, "must be a JSON object")]
    findings = []
    if data.get("disableAllHooks"):
        findings.append(
            Finding(
                "error",
                SETTINGS_JSON,
                "sets `disableAllHooks`; the hooked-rule hooks must stay enabled",
            )
        )
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return findings + [Finding("error", SETTINGS_JSON, "has no `hooks` block")]
    if any(event in hooks for event, _ in CLAUDE_HOOKS) and not os.path.isfile(
        os.path.join(root, *ENGINE_FILE.split("/"))
    ):
        findings.append(
            Finding(
                "error",
                ENGINE_FILE,
                "is missing; the Claude Code hooks in `%s` run it" % SETTINGS_JSON,
            )
        )
    if any(event in hooks for event, _ in RUNTIME_HOOKS) and not os.path.isfile(
        os.path.join(root, *RUNTIME_FILE.split("/"))
    ):
        findings.append(
            Finding(
                "error",
                RUNTIME_FILE,
                "is missing; the Claude Code hooks in `%s` run it" % SETTINGS_JSON,
            )
        )
    # A subagent's stop is not a delivery moment: the engine's stop gate runs in the main context
    # only, so `SubagentStop` holds the runtime entry alone (the verify gate checks subagents).
    engine_matchers = dict(CLAUDE_HOOKS)
    for event, runtime_timeout in RUNTIME_HOOKS:
        if event not in hooks:
            findings.append(Finding("error", SETTINGS_JSON, "hook %s is missing" % event))
            continue
        findings.extend(
            _hook_findings(event, engine_matchers.get(event, False), runtime_timeout, hooks[event])
        )
    return findings


def check_plugin_mentions(root):
    """Check the `opencode-rules` mentions and that only `opencode.json` pins the range."""
    findings = []
    for path in PLUGIN_MENTION_FILES:
        text = _read_text(root, path)
        if text is None:
            findings.append(Finding("error", path, "is missing"))
            continue
        if PLUGIN_NAME not in text:
            findings.append(
                Finding("error", path, "does not mention the `%s` plugin" % PLUGIN_NAME)
            )
    for path in PLUGIN_RANGE_DOCS:
        text = _read_text(root, path)
        if text is None:
            continue
        for match in PLUGIN_RANGE_RE.finditer(text):
            findings.append(
                Finding(
                    "error",
                    path,
                    "repeats the plugin version `%s`; `opencode.json` is the single source "
                    "of the range" % match.group(0),
                )
            )
    return findings


def check_repo(root):
    """Run every check against the repository at ``root`` and return its findings."""
    files = list_files(root)
    tracked_nested = sorted(path for path in tracked_modes(root) if path.endswith("/AGENTS.md"))

    findings = []
    findings.extend(_check_overrides(root, tracked_nested))
    findings.extend(
        Finding(finding.severity, finding.path, finding.message)
        for finding in verify_table.findings(root)
    )
    findings.extend(check_stop_predicates(root))
    hooked_findings, pointer_findings = _check_hooked(root, files)
    findings.extend(hooked_findings)
    findings.extend(pointer_findings)
    findings.extend(check_budget(root))
    findings.extend(check_settings_file(root))
    findings.extend(check_documented_skills(root, files))
    findings.extend(check_opencode(root))
    findings.extend(check_codeowners(root))
    # A missing engine is one finding: the hooked-rule check may already have reported it.
    engine_reported = any(finding.path == ENGINE_FILE for finding in hooked_findings)
    findings.extend(
        finding
        for finding in check_claude_hooks(root)
        if not (engine_reported and finding.path == ENGINE_FILE)
    )
    findings.extend(check_plugin_mentions(root))
    return findings


def main(argv=None):
    parser = argparse.ArgumentParser(description="Check the agent guidance layout.")
    parser.add_argument("--root", default=".", help="repository root (default: .)")
    args = parser.parse_args(argv)
    try:
        findings = check_repo(args.root)
    except (OSError, RuntimeError) as error:
        # A missing root, a non-repository directory or a failing git query is reported like any
        # other error, so callers see the same `severity path: message` shape and exit status 1.
        print("error %s: %s" % (args.root, " ".join(str(error).split())))
        return 1
    for finding in findings:
        print("%s %s: %s" % (finding.severity, finding.path, finding.message))
    return 1 if any(finding.severity == "error" for finding in findings) else 0


if __name__ == "__main__":
    sys.exit(main())

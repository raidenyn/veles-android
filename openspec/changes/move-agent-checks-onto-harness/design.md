## Context

`.agents/harness/` holds copied, dependency-free Node tools from the shared agent harness. `.agents/harness/lock.json`
pins every copied file by hash, `.agents/harness.json` holds one settings section per tool, and each tool's `check`
fails on an edited, missing or extra file and on a settings error. veles has two such tools today, both old, and two
private checkers the harness now covers: `scripts/commitlint.py` and the generic half of
`docs/checks/check_agent_files.py`.

Constraints that shape the design:

- The copies are never edited. A defect is reported upstream.
- An edit of an `AGENTS.md` selects only the `docs` node. That node is plain Python today and its workflow contract
  forbids Node.
- `pr-title` must judge a pull request with a validator the pull request cannot change.
- The old rule engine (`scripts/agent_rules.py`) stays until the next pull request, and so do the checks that guard it.

## Goals / Non-Goals

**Goals:**
- Current versions of `hook-runtime` and `verify-gate`; `commits` and `instruction-files` installed.
- One validator for commit messages, in the hook and in CI, with today's rules.
- One owner for each instruction-file invariant, with today's limits.
- A tampered tool copy fails CI.

**Non-Goals:**
- The rule engine, `branch_pass.py`, `verify.py --hook`, the two-level gate, Superspec and the board.
- New rules or limits, or the tools' shipped rules (`commit-types` ships with `commits`; veles keeps its own guide).
- Turning on telemetry. That is a per-machine file outside the repository.

## Decisions

### D1. Install from the release bundle with the tools' own commands

The tools come from harness release v5.0.1 through each tool's own `update` (the two installed ones) and `install`
(the two new ones). That writes the copies, the lock, an empty settings section and, for `hook-runtime`, the new
`PreToolUse` timeout of 30 seconds in `.claude/settings.json`. `RUNTIME_HOOKS` in `check_agent_files.py` changes from
10 to 30 in the same commit, because the check compares it exactly. `opencode.json` does not change.

*Alternative:* enable the harness plugin on this machine and let it install. Rejected: it changes the owner's own
settings, and the result is the same files.

### D2. `commits` settings

```json
"commits": {
  "types": ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "style", "revert"],
  "scope": "[a-z0-9][a-z0-9./-]*",
  "headerMax": 100,
  "titleMax": 100,
  "squashSuffix": true,
  "breakingNeedsBang": true,
  "blankSecondLine": true,
  "pass": ["^Merge ", "^Revert \"", "^fixup! ", "^squash! ", "^amend! "]
}
```

Every value equals today's. Types and both limits are explicit although they match the defaults, so an update cannot
change them. `pass` leaves out the default's `Reapply "`, which the hook rejects today.

### D3. The hook uses `--file`, CI uses `--title`

`--file` removes comment lines and applies `pass`; that is what a local commit needs. `--title` applies neither, which
is what CI needs, because CI must reject `Revert "…"` and `fixup! …`. `--range` applies `pass` too, so `commit-guard`
keeps its loop over `git rev-list` and calls `lint --title "$message"` for each commit. `commit-guard` gets the same
pinned `setup-node` step as `pr-title`; without it `lint` would run on whatever Node the runner image carries.

Known differences from today, all accepted:

| Input | Where | Today | New |
|---|---|---|---|
| empty or comment-only message | hook | reject | accept; git refuses it itself |
| leading blank line | hook | reject | accept; git strips it |
| text below a scissors line | hook | judged | ignored; CI still judges it |
| a `#` line directly under the header, or before it | CI | skipped | judged, so rejected |
| a lone CR as a line end | CI | line end | ordinary character, so a `BREAKING CHANGE:` after one needs no `!` |
| a CRLF header at the 100-character limit that ends with ` (#12)` | CI | accept | reject; the CR hides the suffix |
| a `#` line when git's `core.commentChar` is another character | hook | skipped | judged as text |

GitHub titles are single lines and GitHub ends body lines with CRLF or LF, so the lone-CR row needs a hand-made commit.

*Alternative:* `--file` in CI, as the present workflow does with a message file. Rejected: it would accept
git-generated titles.

### D4. The commit hook checks the Node version itself

`lint` does not check the Node version; only `install` and `update` do. `.githooks/commit-msg` therefore runs a
one-line `node -e` test for major version 24 or newer, then `exec`s the CLI. When Node is missing or older, the hook
prints that it needs Node 24 or newer, names `--no-verify` as the way to skip, and exits 1. This is the behaviour and
message shape of today's Python test. No Python runs in this hook.

*Alternative:* warn and let the commit through without Node. Rejected: today a missing interpreter stops the commit, and
a silent gap would be a weakening.

### D5. `pr-title` runs the base commit's validator, always

The job checks out the base commit, sets up the pinned Node, joins title, blank line and body into one shell variable
taken from `env`, and then:

- runs `node .agents/harness/commits/cli.mjs lint --title "$message"` when that file exists in the base commit;
- otherwise runs `python3 -I scripts/commitlint.py --message "$message"` from the same base commit.

The second branch serves this pull request and any whose base is older. A base with neither file fails the job. The
step that fetched the validator from the head commit is removed, so no code from a pull request judges it.

The message file goes away because `--title` takes an argument. The body already arrives in an environment variable,
which Linux limits to about 128 KiB per string, as it does an argument. An oversized body fails the job.

The Python branch can be deleted once no open pull request has an older base; the rule-engine pull request does that.

The workflow contract keeps a test for each property and each mutation gets an equivalent for the new form:

- only the base commit is checked out; the job names no head SHA and fetches nothing;
- title and body come from `env` and both reach the validator, in both branches;
- the harness branch comes first, the Python branch reads the checked-out base, and there is no third branch;
- neither `pr-title` nor `commit-guard` uses `--file`, `--range` or `--allow-git-generated`;
- both set up the pinned Node, by the same commit and version as `check-tooling.yml`;
- `commit-guard` still validates every commit in the pushed range and names each bad one.

*Alternative:* take the new tool from the head for this one pull request. Rejected: more steps, and it runs head code.

### D6. `instruction-files` settings

The section carries today's constants: root cap 40 and nested cap 40, the two run-from-root notices, `## Rules` as a
required nested line, the 12 node folders, `claudeMd: "none"`, the four legacy paths with a hint each, and
`rules` with cap 24,000, repo cap 4,096, the three always-on rules and the six moved rules. `links.rules` and
`links.skills` are on.

An empty or loosened section passes the tool's own `check` and `lint`, so the values need a guard of their own. A test
pins both sections exactly, as `test_constants_are_exact` pins today's constants, and asserts that `nodes.paths` equals
`NODE_FILES`.

### D7. What `check_agent_files.py` keeps

| Invariant | Owner after this change |
|---|---|
| line caps, run-from-root notices, `## Rules`, required node files, root node map | `instruction-files lint` |
| legacy files and folders, any `CLAUDE.md` | `instruction-files lint` |
| `.agents/rules/`: names, flat folder, size, keys, frontmatter, scope, listing, always-on set, moved rules | `instruction-files lint` |
| `.claude/rules`, `.claude/skills/<name>` links, orphans, Windows stand-ins | `instruction-files lint` |
| `.claude/settings.json` is a regular file | `check_agent_files.py` |
| `openspec-*` skills equal the list in `docs/openspec-skills.md` | `check_agent_files.py` |
| component-map overrides, verify table, `opencode.json`, CODEOWNERS, plugin mentions | `check_agent_files.py` |
| hook wiring, hooked-rule files, pointer block, stop predicates, delivery budget | `check_agent_files.py`, until the rule-engine pull request |

The file keeps its name, command and output format. Its `--platform` option goes away, because only the link checks
used it. `NODE_FILES` stays as the source of the exact override targets; `SCOPES` stays because hooked-rule names use
it. The offline guard and its exemptions do not change.

"The agent-file check" in specs and docs now names the pair: the lint and this script.

### D8. Where the lint runs

- **CI:** `docs / agent-files` gets the pinned `actions/setup-node` step (the commit and Node version
  `check-tooling.yml` uses) and `node .agents/harness/instruction-files/cli.mjs lint` directly after
  `check_agent_files.py`. The offline guard stays the first `run:` step, followed by the agent-file script.
- **Local gate:** a `docs.instruction-files` entry of kind `check` in `scripts/verify-commands.json`.
- **Contract:** the docs workflow contract allows exactly this one Node command and only the pinned `setup-node` in
  `agent-files`. Installs, downloads, other Node commands, and Node in `unit-tests` stay forbidden. Every existing
  mutation case stays; new ones cover a dropped lint, an unpinned `setup-node`, another Node script and Node in the
  unit-test job.

`docs / unit-tests` stays plain Python.

### D9. Each tool's `check` runs in `tooling / unit-tests`

`check-tooling.yml` runs `check` of all four tools, two of them already. `.agents/harness/` and `.agents/harness.json`
already select `tooling` and `docs`, so an edited copy or setting reaches both `check` and `lint`. The workflow
contract gains a test that every tool in `.agents/harness/lock.json` has a `check` step, so a later tool cannot be
forgotten. As today, `check` is not in the verify table: a tampered copy is caught in CI, not by the local gate.

### D10. A separate Node 24 requirement in the verify table

The table's `node` requirement accepts Node 22, which the web extension supports. The harness tools need 24. A new
requirement `harness.node` (minimum 24) is used by `docs.instruction-files` and by `tooling.scripts-test` and
`tooling.verify-tests`, whose suites now start the tools. `node` does not change, so the web extension's checks still run on Node 22. The cost: on a machine
without Node 24, `tooling.scripts-test` is `NOT RUN` with the fix text, where today it needs only Python and Java. The
updated gate itself needs Node 24, so an agent's machine has it.

### D11. Tests

- `scripts/tests/test_commit_settings.py` replaces `test_commitlint.py`. It runs the CLI against the real
  `.agents/harness.json` with every case of the old suite, in the mode that now carries it, plus the `--title`
  rejections of git-generated headers. It also checks the D3 table's hook rows, so a later tool version that changes
  them is noticed.
- `scripts/tests/test_commit_msg_hook.py` runs the hook with a `PATH` that holds `git` and `node` but no Python: a
  valid message passes, an invalid one fails. Without Node, and with a stand-in that reports Node 22, it fails with
  the message.
- `scripts/tests/test_instruction_files.py` builds a small repository from the real settings, asserts that it is
  clean, then seeds one violation per case and asserts the reported path. It covers every group the old check loses.
  It does not read veles's own `AGENTS.md` files, because an edit of those does not select `tooling`. Caps are tested
  at the limit and one above (40 and 41 lines, 4,096 and 4,097 bytes, 24,000 and 24,001 bytes).
- The exact-settings test of D6 covers both sections and lives in `docs/checks/test_check_agent_files.py`: it only reads
  JSON, and an edit of `NODE_FILES` or of `.agents/harness.json` selects the `docs` node. An edit of `.agents/harness.json` alone selects no related test
  in the local task gate, so a loosened value is caught by CI or by `verify.py --branch`.
- `test_agent_rules.py` reads the type list from `.agents/harness.json` for the commit-type guide test.
- `docs/checks/test_check_agent_files.py` drops the tests of moved groups. Each dropped test maps to a case in
  `test_instruction_files.py`; the plan holds the mapping. One pair has no equivalent: the Windows warning for a link
  that is a text file. The tool keeps that behaviour but offers no way to choose the platform, so its upstream suite
  covers it (`required-link.test.mts`, `links.test.mts`) and veles's own test goes away.

No test sleeps or reads the clock. Cases run in a small thread pool, because each starts a Node process.

### D12. Acceptance beyond the test suite

- The rehearsed comparison of old and new checks (46 seeds, 15 edge cases, 34 titles) is repeated on the final
  settings before the old code is deleted, and the result goes into the verification report.
- The updated gate is seen working in a live session: a failing edit reports, a ticked task runs the gate, a turn end
  runs the gate.
- A changed byte in a tool copy fails that tool's `check`.
- `pr-title` on this pull request shows the base-commit branch. `commit-guard` first runs with the new tool on the
  merge itself; its loop is run locally beforehand on a range that holds a bad commit.

## Risks / Trade-offs

- [Contributors without Node 24 cannot commit with the hook installed] → the hook's message says what to install and
  how to skip; `CONTRIBUTING.md` names the requirement; CI validates the title anyway.
- [A graphical git client may not see a version-managed Node] → same message; today's hook has the same limit for
  Python.
- [The new gate behaves differently in a live session] → the live run in D12; one revert restores the old copies, lock
  and timeout together.
- [Open sessions keep the old hook timeout or handler] → the pull request says to restart Claude Code and OpenCode
  sessions.
- [The node list exists in `harness.json` and in `NODE_FILES`] → `docs/agent-guidance.md` names both for a new node; a
  missing override is still an error for any tracked nested `AGENTS.md`.
- [An oversized pull request body cannot be validated] → the job fails, as today.
- [`docs / agent-files` downloads Node through `setup-node`] → the action is pinned by commit and already used in
  `tooling`.

## Migration Plan

One pull request, in this order: update the installed tools; install and wire `commits`; install and wire
`instruction-files`; trim the old check; docs. Each commit leaves the checks green. The required check names
`pr-title` and `ci-ok` do not change, so the branch rules stay as they are.

Rollback is one revert, with a conventional title, because `pr-title` rejects GitHub's default `Revert "…"`. The base of
that revert has no `scripts/commitlint.py`, so its restored workflow takes the validator from the head with a warning,
as it did when the validator was introduced.

## Open Questions

None.

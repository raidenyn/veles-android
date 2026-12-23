# commit-conventions Specification

## Purpose
TBD - created by archiving change component-releases-and-conventional-commits. Update Purpose after archive.

## Requirements
### Requirement: Single commit message validator
The repository SHALL use the agent harness tool `.agents/harness/commits/cli.mjs` as the single Conventional Commits
validator for the local hook and CI, configured only by the `commits` section of `.agents/harness.json`. That section
MUST name the accepted types, the scope pattern, the 100-character header limit for both modes, the squash-suffix
allowance, the blank second line, the `!` rule and the git-generated patterns, so that a tool update cannot change
them. The validator MUST print the reason for every rejection.

The hook MUST use the file mode, which skips comment lines and leading blank lines, ignores text below a scissors line,
and accepts the configured git-generated subjects and an empty or comment-only message. CI MUST use the title mode,
which judges the whole message as written, with none of these allowances, and MUST NOT use the file or range mode. Both modes MUST read
CRLF line endings as line ends.

#### Scenario: Same validator everywhere
- **WHEN** the hook and the `pr-title` check validate the same message, and it is not empty, git-generated, or one with comment lines, a leading blank line or a scissors line
- **THEN** both run the `commits` tool with the same settings and reach the same verdict

#### Scenario: Windows line endings and git comments
- **WHEN** the hook receives `fix: a\r\n\r\nbody\r\n# Please enter the commit message\r\n`
- **THEN** the message is accepted

#### Scenario: Hook is more lenient than CI
- **WHEN** a message is empty, holds only comments, starts with a blank line, or has a `BREAKING CHANGE:` line only below a scissors line
- **THEN** the hook's mode accepts it if its remaining text is valid or empty, and the title mode rejects it

#### Scenario: CRLF body in CI
- **WHEN** the title mode gets `feat: a\r\n\r\nBREAKING CHANGE: x\r\n`
- **THEN** it rejects the message for the missing `!`, and it accepts `feat: a\r\n\r\nbody\r\n`

#### Scenario: Squash suffix
- **WHEN** a valid 100-character header is followed by ` (#123)`
- **THEN** both modes accept it, and with 101 characters before the suffix both reject it

#### Scenario: Settings loosened
- **WHEN** a change alters a value of the `commits` section, or empties the section
- **THEN** the test that pins the section fails

### Requirement: Commit header format
A message SHALL have a header `type(scope)!: subject` where type is one of `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `style`, `revert`. Scope and `!` MUST be optional, a scope MUST be lowercase, the subject MUST be non-empty, and the header MUST be at most 100 characters.

#### Scenario: Valid header
- **WHEN** the validator checks `feat(android): add auto-copy toggle`
- **THEN** it exits 0

#### Scenario: Missing type
- **WHEN** the validator checks `OTP-26: add auto-copy toggle`
- **THEN** it exits non-zero and explains that the header must start with an allowed type

#### Scenario: Header too long
- **WHEN** the header is 101 characters long
- **THEN** it exits non-zero and reports the length

### Requirement: Body and breaking-change footer
A body SHALL be separated from the header by a blank line. A `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer MUST be accompanied by `!` in the header.

#### Scenario: Missing blank line
- **WHEN** the body starts on the line directly after the header
- **THEN** it exits non-zero and asks for a blank line

#### Scenario: Breaking footer without bang
- **WHEN** the header is `feat(protocol): v2 frames` and the body has `BREAKING CHANGE: v1 removed`
- **THEN** it exits non-zero and asks for `feat(protocol)!:`

### Requirement: Git-generated messages in the local hook
The local hook SHALL accept git-generated subjects (`Merge …`, `Revert "…"`, `fixup! …`, `squash! …`); CI checks MUST NOT accept them.

#### Scenario: Fixup commit locally
- **WHEN** a contributor runs `git commit --fixup HEAD`
- **THEN** the hook accepts it, while `pr-title` rejects a title `fixup! feat: a`

### Requirement: Local commit hook
The repository SHALL ship `.githooks/commit-msg`, which runs the validator with Node 24 or newer and needs no Python. When Node is missing or older, the hook MUST reject the commit with a message that names the required version and the way to skip the check. The Gradle task `installGitHooks` MUST set `core.hooksPath` to `.githooks` only when it is unset, MUST leave any other configured value unchanged with a warning, MUST do nothing when `CI` is `true`, and MUST run as part of every Android build (`:app:preBuild`). No root `package.json` and no npm lifecycle script MUST be required.

#### Scenario: Android contributor
- **WHEN** a contributor with no `core.hooksPath` runs `./gradlew assembleDebug`
- **THEN** `core.hooksPath` becomes `.githooks` and `git commit -m "wip"` is rejected

#### Scenario: Machine without Python
- **WHEN** `PATH` holds git and Node 24 but no Python, and the message is `wip`
- **THEN** the hook rejects it, and it accepts `fix: a thing`

#### Scenario: Node missing or too old
- **WHEN** `PATH` holds no Node, or a Node older than 24
- **THEN** the hook exits non-zero and prints that it needs Node 24 or newer

#### Scenario: Existing custom hooks
- **WHEN** `core.hooksPath` is already `~/.git-hooks`
- **THEN** `installGitHooks` prints a warning and leaves it unchanged

#### Scenario: Non-Android contributor
- **WHEN** a contributor who never builds Android runs `./gradlew installGitHooks`
- **THEN** the hook is installed

#### Scenario: CI does not install hooks
- **WHEN** a Gradle build runs with `CI=true`
- **THEN** the git configuration is not changed

### Requirement: PR title check
A workflow `pr-title.yml` SHALL validate the PR title and body as the check `pr-title` on `pull_request` types `opened`, `edited`, `reopened` and `synchronize`, without skipping any event. It MUST pass the title and body through environment variables, never by interpolating them into a script, and MUST run the validator and its settings from the PR's base commit, on a pinned Node. When the base commit has no `.agents/harness/commits/cli.mjs`, the check MUST run that base commit's `scripts/commitlint.py` instead, and MUST fail when the base has neither. It MUST NOT run a validator from the PR's head. No other workflow MUST trigger on `edited`.

#### Scenario: Title fixed after failure
- **WHEN** `Update installer` is renamed to `fix(installer): handle missing registry key`
- **THEN** `pr-title` re-runs and passes and no other workflow starts

#### Scenario: New commit pushed
- **WHEN** a new commit is pushed to a PR with a valid title
- **THEN** `pr-title` reports on the new head commit

#### Scenario: PR edits the validator
- **WHEN** a PR modifies `.agents/harness/commits/` or the `commits` settings to accept any title
- **THEN** that PR's `pr-title` check uses the base commit's validator and settings

#### Scenario: Base older than the tool
- **WHEN** the base commit has `scripts/commitlint.py` and no `.agents/harness/commits/cli.mjs`
- **THEN** `pr-title` judges the title and body with the base commit's `scripts/commitlint.py`

#### Scenario: Breaking body without bang
- **WHEN** the title is `feat(protocol): v2 frames` and the body holds `BREAKING CHANGE: v1 removed`
- **THEN** `pr-title` fails

#### Scenario: Git-generated title
- **WHEN** the title is `Revert "feat: a"`
- **THEN** `pr-title` fails

#### Scenario: Body edit with invalid title
- **WHEN** only the body of a PR with an invalid title is edited
- **THEN** `pr-title` re-runs and still fails

#### Scenario: Title with shell syntax
- **WHEN** the title is ``feat: `rm -rf /` $(id)``
- **THEN** the text is validated as data and nothing is executed

### Requirement: Squash commits equal the checked PR title
The repository SHALL allow only squash merges into `master`, with the squash commit title from the PR title and message from the PR body, and a `master` ruleset requiring a pull request, the checks `pr-title` and `ci-ok`, and linear history, blocking force pushes and deletion.

#### Scenario: Single-commit PR
- **WHEN** a PR with one commit `wip` titled `fix(web-extension): debounce reconnect` is squash-merged with the default message
- **THEN** the `master` commit subject is `fix(web-extension): debounce reconnect`

### Requirement: Post-merge commit guard
Every push to `master` SHALL run `commit-guard`, which validates each pushed commit with the shared validator in title mode, on a pinned Node, and fails with an annotation naming every non-conforming commit.

#### Scenario: Hand-edited squash title
- **WHEN** a squash merge lands with the subject `misc fixes`
- **THEN** `commit-guard` fails and names that commit, and the release planner ignores it

### Requirement: Commit and PR type guidance
The repository SHALL give agents a type guide for commit subjects and PR titles in
`.agents/hooked-rules/repo-commit-types.md`, delivered as the `hooked-rule-delivery` capability defines.

The guide is advisory. The `commits` tool stays the only validator, and neither the type list nor the release bump
rules change.

**Format.** The guide MUST keep the format rule: every commit subject and PR title is a Conventional Commit
`type(scope)!: subject`, with scope and `!` optional, as the "Commit header format" requirement defines.

**Types.** It MUST give one line per accepted type:

- `feat` — new behaviour a user of a shipped product can see (the Android app, the web extension, the native host,
  the installer). Bumps the minor version of the touched components.
- `fix` — corrects wrong behaviour in a shipped product. Bumps the patch version of the touched components.
- `perf` — a shipped product gets faster or smaller with no behaviour change. Bumps the patch version of the
  touched components.
- `refactor` — restructures product code with no behaviour change.
- `test` — only adds or changes tests.
- `docs` — Markdown and documentation, including agent rules, skills, `AGENTS.md` and `openspec/`.
- `build` — Gradle, dependencies (including dev dependencies), toolchains, and release packaging such as signing and
  git-cliff config.
- `ci` — GitHub workflows, including release and CD workflows, and the scripts only CI runs.
- `style` — formatting only.
- `revert` — undoes an earlier commit.
- `chore` — only when nothing above fits.

**Bump and mixed changes.**

- The guide MUST state that `!` and a `BREAKING CHANGE:` footer are used only with `feat`, because any `!` bumps
  the major version of the touched components and major bumps are reserved for features.
- It MUST state that a mixed change takes the type of its purpose, not of most of its files.

**Triggers.** The rule's gates MUST be `git commit`, `gh pr create` and `gh pr edit`. Its moments MUST be the
`openspec-apply-change` and `opsx:apply` skills and the command `openspec instructions finalize`.

**Related guidance.** `scripts/AGENTS.md` MUST say that guidance-only changes are typed `docs`.

#### Scenario: Agent guidance change
- **WHEN** an agent reads the guide before committing a new rule file
- **THEN** the guide directs it to `docs`, not `feat` or `chore`

#### Scenario: CI tooling change
- **WHEN** an agent reads the guide before committing a workflow change with its docs
- **THEN** the guide directs it to `ci`

#### Scenario: Breaking marker
- **WHEN** an agent reads the guide before committing a breaking change
- **THEN** the guide directs it to use `!` or a `BREAKING CHANGE:` footer only on a `feat` commit

#### Scenario: User-visible feature with tests
- **WHEN** an agent commits a new Android screen together with its tests and docs
- **THEN** the guide directs it to `feat`

#### Scenario: Every type covered
- **WHEN** the guide is compared with `commits.types` in `.agents/harness.json`
- **THEN** each of the 11 types has exactly one guide line

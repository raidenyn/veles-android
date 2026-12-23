## MODIFIED Requirements

### Requirement: Git-generated messages in the local hook
The local hook SHALL accept git-generated subjects (`Merge …`, `Revert "…"`, `fixup! …`, `squash! …`, `amend! …`); CI checks MUST NOT accept them.

#### Scenario: Fixup commit locally
- **WHEN** a contributor runs `git commit --fixup HEAD`
- **THEN** the hook accepts it, while `pr-title` rejects a title `fixup! feat: a`

### Requirement: PR title check
A workflow `pr-title.yml` SHALL validate the PR title and body as the check `pr-title` on `pull_request` types `opened`, `edited`, `reopened` and `synchronize`, without skipping any event. It MUST pass the title and body through environment variables, never by interpolating them into a script, and MUST run the validator and its settings from the PR's base commit, on a pinned Node. When the base commit has no `.agents/harness/commits/cli.mjs`, the check MUST fail. It MUST NOT run a validator from the PR's head. No other workflow MUST trigger on `edited`.

#### Scenario: Title fixed after failure
- **WHEN** `Update installer` is renamed to `fix(installer): handle missing registry key`
- **THEN** `pr-title` re-runs and passes and no other workflow starts

#### Scenario: New commit pushed
- **WHEN** a new commit is pushed to a PR with a valid title
- **THEN** `pr-title` reports on the new head commit

#### Scenario: PR edits the validator
- **WHEN** a PR modifies `.agents/harness/commits/` or the `commits` settings to accept any title
- **THEN** that PR's `pr-title` check uses the base commit's validator and settings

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

#### Scenario: Base older than the tool
- **WHEN** the base commit has no `.agents/harness/commits/cli.mjs`
- **THEN** `pr-title` fails, and it passes for a valid title once the branch is updated onto a base that has it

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
`openspec-apply-change` skill and the command `openspec instructions finalize`.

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

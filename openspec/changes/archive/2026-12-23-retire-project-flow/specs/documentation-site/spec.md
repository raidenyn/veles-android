## MODIFIED Requirements

### Requirement: Published set
The published files SHALL be exactly, apart from Mintlify's default ignores, `docs.json`, `BUILD.md`, the files under
`docs/user/`, `docs/dev/` and `docs/assets/`, the pages `docs/ci.md`, `docs/project-board.md`,
`docs/releasing.md` and `docs/reproducible-builds.md`, the files under `docs/decisions/` and
`docs/rfcs/`, and the files under `openspec/specs/`. Every other file MUST stay unpublished until the
allowlist names it.

#### Scenario: Internal records stay off the site
- **WHEN** the site is deployed
- **THEN** requests for an `otp-*` page in `docs/`, a file under `docs/superpowers/`, a file under `openspec/changes/` and `AGENTS.md` return Not Found

#### Scenario: A new internal note
- **WHEN** a contributor adds a new Markdown file directly under `docs/`
- **THEN** it is not published, because no allowlist line names it

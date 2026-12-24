## Why

The repository limits cyclomatic complexity for Kotlin and nothing for its other languages, so functions grow unnoticed:
308 of them score above 15 on cognitive complexity today, the highest 247. The owner wants to block new complexity now
and pay the existing excess down gradually. One shared check with one committed baseline is the only option that stops a
listed function from growing and also shows the debt that remains.

## What Changes

- A check in `verify/complexity/` scores every function in Kotlin, TypeScript/JavaScript, Python and Rust and
  compares the scores with one baseline file. The limit is 15.
- New complexity fails. A listed function that gets worse fails. An improvement fails until the baseline is lowered.
- An `update` command lowers and removes entries, and adds one only for a rename, a split or a move.
- A `show` command prints the listed functions and those close to the limit in given files.
- An `install` command fetches four pinned, verified development tools: detekt, Biome, complexipy, rust-code-analysis.
- A new CI node `complexity` runs the full check behind `ci-ok`. The verify gate runs the incremental check at every
  turn end and in the `task-end` level.
- An always-on agent rule states the limit before an agent edits code.
- A documentation page explains the limit, how to read a failure, how to update the baseline and how to pay it down.
- Issues for the pay-down are filed, one or more per module.

No listed function is refactored, and no shipped product or product manifest changes.

## Capabilities

### New Capabilities

- `cognitive-complexity-limit`: the limit, the scope, the baseline and its rules, the two modes, the commands, the
  pinned tools and the advance notice to agents.

### Modified Capabilities

- `ci-pipeline`: the new `complexity` node, its check, and the changed paths that now also select it.
- `agent-guidance-layout`: the always-on rules are four instead of three.

## Impact

- **New:** `verify/complexity/`, `.github/workflows/check-complexity.yml`, `.agents/rules/repo-cognitive-complexity.md`,
  `docs/cognitive-complexity.md`.
- **Changed:** `.github/components.json`, `.github/workflows/ci.yml`, `scripts/verify-commands.json`,
  `verify/check-remote-code.mjs`, `.agents/harness.json`, the root and `verify/` `AGENTS.md`, `docs/ci.md`,
  `docs/verify.md`, `docs/agent-guidance.md`, and the tests that pin the component map, the workflows and the rules.
- **Dependencies:** four development tools, approved by the owner. Their licences (Apache-2.0, MIT, MPL-2.0) are on the
  allow-list of `.license-policy.json`.
- **Developers:** each machine runs `install` once (about 160 MB in the user's cache folder). A turn end takes up to a
  few seconds longer when measured files changed.

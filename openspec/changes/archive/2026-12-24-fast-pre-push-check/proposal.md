## Why

The check before a push takes 26 seconds to 7.5 minutes in a built checkout, and has taken up to 26 minutes when much had to
be compiled. The goal is about 3 minutes. Most of the time goes to checks that CI runs and requires anyway, and to a second
run of checks that passed seconds before on the same content.

## What Changes

**Slow checks**
- From: the task gate runs `lintDebug`, `:app:releaseHookGuard` and `verify/verify-supply-chain.sh` for their nodes.
- To: they run in the branch gate (`verify.py --branch`) and in CI only; the task gate lists them as not run.
- Reason: after an app code change the first two take 3 to 13 minutes together.
- Impact: non-breaking; such a failure is found on the pull request instead of before the push.

**Passes at the push check**
- From: `verify_gate.py --push` runs every affected node again.
- To: it skips a node whose recorded pass still matches, as the turn-end command does. It still refuses a checkout that is not clean.
- Reason: `run task-end` runs the same checks twice.
- Impact: non-breaking.

**Key of a remembered pass**
- From: a changed file counts by path, mode and content.
- To: it also counts whether git tracks it.
- Reason: some checks read only tracked files, so a pass with an untracked file must not cover the commit that adds it.
- Impact: records made before this change are not used.

**Files of another node**
- From: some tooling and docs commands read files that belong to another node, and their entries do not say so.
- To: the entries declare those files as inputs, and the remaining risk is a documented known limit.
- Reason: a remembered pass must not cover a change of a file that the command reads.
- Impact: non-breaking.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `affected-node-verification`: the push check reuses remembered passes; a slow check that CI runs may be left to the branch gate and CI.
- `agent-guidance-layout`: the scenario on the Android lint rule says which gate runs `lintDebug`.
- `verification-stop-hook`: both commands of the verify gate reuse remembered passes; the key holds the tracked state of a changed file.

## Impact

`scripts/verify.py`, `scripts/verify_gate.py`, `scripts/verify-commands.json`, their tests and `docs/verify.md`. No product code,
no workflow, no dependency and no gate setting changes.

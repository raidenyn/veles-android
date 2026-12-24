## 1. The rule

- [x] 1.1 Baseline file format and configuration: `baseline.py` reads, checks and writes `baseline.tsv`, and the `setup` line follows from `config.json` and `tools.json`; its suite passes (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 1.2 Comparison: `ratchet.py` decides raised, added, split, renamed and moved complexity as design D8 and D9 say; its suite covers every row and every accept and reject case of the spec (evidence: verify/complexity unittest suite at 756b0fc2)

## 2. Measuring

- [x] 2.1 Tools: `cli.py install` puts the four pinned, verified tools into the shared cache; a wrong digest, a missing tool and a detekt version that differs from the Android build each exit 2 (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 2.2 Sources: `sources.py` gives files in scope, changed files, the merge base and the staging copy; its suite runs against temporary git repositories (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 2.3 Kotlin and Python scores with names, exemptions and parse errors, tested with the real tools (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 2.4 TypeScript/JavaScript and Rust scores with names, exemptions and parse errors, tested with the real tools (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 2.5 `measure.py` starts only the needed tools at the same time, under one deadline, and fails when a file is unaccounted for (evidence: verify/complexity unittest suite at 756b0fc2)

## 3. The commands

- [x] 3.1 `check` in incremental and full mode, with the messages and exit codes of design D9, D10 and D12 (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 3.2 `update` and `show` (evidence: verify/complexity unittest suite at 756b0fc2)
- [x] 3.3 The first `baseline.tsv` is written from the repository, `check --full` passes on it, and its counts per language are compared with the design's 20, 99, 134 and 55 (evidence: check --full passes, 308 entries at 756b0fc2)

## 4. Where it runs

- [x] 4.1 Component node, workflow, `ci-ok`, scanner scope, verify table and every test that pins them, in one commit (evidence: workflow-contracts 62/62, scripts suites, verify gate complexity PASS at c39f1604)
- [x] 4.2 The always-on rule, its settings and the tests that pin the set of rules (evidence: instruction-files lint, rule-engine, docs/checks 212 OK at 954af2dd)
- [x] 4.3 `docs/cognitive-complexity.md` and the pages that point to it (evidence: check_agent_files and check_site pass at bfb8a8c1)

## 5. Proof and pay-down

- [x] 5.1 Every acceptance line of the issue is shown on the real repository, in both modes, with times; a fresh agent session names the limit before it reads a file (evidence: acceptance run in both modes on the real repository, turn-end gate catch and fresh session at eaf80ad1)
- [x] 5.2 Pay-down issues are filed, one or more per module, shipped code first, and listed for the pull request (evidence: issues #214 to #228 read back, 308 entries each in one issue at eaf80ad1)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

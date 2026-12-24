## 1. The rule

- [ ] 1.1 Baseline file format and configuration: `baseline.py` reads, checks and writes `baseline.tsv`, and the `setup` line follows from `config.json` and `tools.json`; its suite passes
- [ ] 1.2 Comparison: `ratchet.py` decides raised, added, split, renamed and moved complexity as design D8 and D9 say; its suite covers every row and every accept and reject case of the spec

## 2. Measuring

- [ ] 2.1 Tools: `cli.py install` puts the four pinned, verified tools into the shared cache; a wrong digest, a missing tool and a detekt version that differs from the Android build each exit 2
- [ ] 2.2 Sources: `sources.py` gives files in scope, changed files, the merge base and the staging copy; its suite runs against temporary git repositories
- [ ] 2.3 Kotlin and Python scores with names, exemptions and parse errors, tested with the real tools
- [ ] 2.4 TypeScript/JavaScript and Rust scores with names, exemptions and parse errors, tested with the real tools
- [ ] 2.5 `measure.py` starts only the needed tools at the same time, under one deadline, and fails when a file is unaccounted for

## 3. The commands

- [ ] 3.1 `check` in incremental and full mode, with the messages and exit codes of design D9, D10 and D12
- [ ] 3.2 `update` and `show`
- [ ] 3.3 The first `baseline.tsv` is written from the repository, `check --full` passes on it, and its counts per language are compared with the design's 20, 99, 134 and 55

## 4. Where it runs

- [ ] 4.1 Component node, workflow, `ci-ok`, scanner scope, verify table and every test that pins them, in one commit
- [ ] 4.2 The always-on rule, its settings and the tests that pin the set of rules
- [ ] 4.3 `docs/cognitive-complexity.md` and the pages that point to it

## 5. Proof and pay-down

- [ ] 5.1 Every acceptance line of the issue is shown on the real repository, in both modes, with times; a fresh agent session names the limit before it reads a file
- [ ] 5.2 Pay-down issues are filed, one or more per module, shipped code first, and listed for the pull request

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

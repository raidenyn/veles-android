## 1. Reuse passes at the push check

- [ ] 1.1 The key of a remembered pass holds whether git tracks a changed file: a pass with an untracked file does not cover its commit, a pass with a modified tracked file does
- [ ] 1.2 `verify_gate.py --push` reads remembered passes on a clean checkout and still refuses any other checkout
- [ ] 1.3 The commands of the task gate that read files of another node declare them as inputs, so an edit of such a file ends the remembered pass

## 2. Leave the slow checks to CI

- [ ] 2.1 The task gate plans neither `android.lint`, `android.release-hook-guard` nor `supply-chain.supply-chain` and lists each as branch-only; the branch gate plans all three

## 3. Documentation and measurement

- [ ] 3.1 `docs/verify.md` describes both changes and the agent-file and offline checks pass
- [ ] 3.2 The time of the turn-end command and the push check after an Android edit in a built checkout is measured and recorded in `plan.md`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

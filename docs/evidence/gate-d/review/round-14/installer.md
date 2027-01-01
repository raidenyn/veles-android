# Gate D round 14 — installer and supply chain

Reviewed commit `9ab041a7` against `0c50792c` for `.github` and `verify`.

**Round 13 findings: both fixed.**

1. **Low — commit guard could pass when Git failed and the requested SHA was empty.** Fixed at `.github/workflows/build-web-extension.yml:34–36`. Under `bash -e`, the baseline exited `0` in that case; the revised guard exited `128`. The revised guard also accepted a matching SHA and rejected mismatched and empty inputs when Git succeeded.
2. **Low — the contract test accepted a non-fatal guard.** Fixed at `verify/test/workflow-contracts.test.mjs:373–378`. The assertion matches the complete guard step and rejects the `|| true` mutation. The targeted test passed.

**New findings:** None in the reviewed diff.

**Not checked:** The full verifier suite, a live GitHub Actions run, and end-to-end extension packaging or installer execution.

Verdict: 0 critical, 0 high, 0 medium, 0 low

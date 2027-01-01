# Gate D round 13 — installer and supply chain

Reviewed `0c50792c7484ec506f59406f66f15f82027c9641` against `57a71163`, scoped to `.github` and `verify`. Both callers still select the same commit for every supported trigger. I found two low-severity issues; neither affects the current release path.

## Findings

- **Low — The SHA guard can pass if Git fails and the requested SHA is empty.** `.github/workflows/build-web-extension.yml:31–34` compares Git’s output without checking Git’s exit status. I confirmed that running the command outside a checkout with an empty `REQUESTED_SHA` returns success. Neither current caller supplies an empty SHA, so this does not affect their builds. Resolve `HEAD` in a separate command that must succeed before comparing it.
- **Low — The contract test catches guard deletion but accepts a non-fatal guard.** `verify/test/workflow-contracts.test.mjs:373` matches the expected command as a prefix. An in-memory mutation confirmed that deleting the guard fails the assertion, while appending `|| true` passes it. Assert the complete guard step, including that it runs unconditionally and that failure stops the job.

## Verification

- `release-build.yml:19–23,81–92` still builds the PR head for eligible `opened`, `reopened`, `synchronize`, `labeled`, and `unlabeled` events, and the pushed `github.sha` for eligible `master` pushes. `publish-release.yml:45–46,271–278` still builds the dispatch’s `github.sha` when the extension is selected for release. In each case, the reusable workflow’s checkout and the caller’s input agree.
- Five targeted workflow contract tests passed. With a valid checkout, the guard accepted the matching SHA and rejected a different or empty SHA before build steps could run.
- `verify/verify-sboms.mjs:22–29` produced identical npm purls before and after the change for all 217 entries across the two production npm lockfiles.

**Not checked:** hosted GitHub Actions execution, CodeQL alert closure, SBOM regeneration, release publication, signing, notarization, or installer execution.

Verdict: 0 critical, 0 high, 0 medium, 2 low

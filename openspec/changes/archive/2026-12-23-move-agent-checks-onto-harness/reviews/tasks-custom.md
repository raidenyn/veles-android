# Review record: tasks — reviewer custom (Opus 5.6, medium)

Preset: custom (Opus 5.6, medium), named by the owner for this session.
Upstream inputs:
- brainstorm.md sha256 f25e5fdbb1c84629458b9a7949a2c35c38c46229c0d84ac6f2f24b7eb2f17df4
- proposal.md sha256 40bcd5da5469965f3b6e27a98c1a9ef13b61558b5616c98a56ea56d3d0740d64
- design.md sha256 5746789461a69029c33df2b4c17839c50d4b2ab0607049f9be6803f8823865a6 — re-pointed after the non-triggering fix N2 of the tasks review (D10 names one more user)
- specs/agent-guidance-layout/spec.md sha256 6b4f3c64254384651591605d5fa8392811a552447825b055a84be1a00e7e3285
- specs/ci-pipeline/spec.md sha256 62a8fb140ef1168c886c117384aa0700b1906300db34696c5c13d0bbc6287e67
- specs/commit-conventions/spec.md sha256 b39d882194fd291b8a7b3d707e50b2981ec2d9493336586d562bebf9cbb42a63
- specs/hooked-rule-delivery/spec.md sha256 f0db9b1c3d4ad329abba7e4e403fd12b3f92e964d1256b804194b4d748f22d0b

Cap: 5 rounds per reviewer per pass.

## Pass 1

### Round 1 — verdict: approve (0 critical, 0 high, 4 medium, 6 low)

| # | Severity | Finding | Disposition |
|---|---|---|---|
| M1 | medium | The Node 24 requirement breaks two tests of `test_verify.py`. | Fixed in 2.1, with a Node 22 case. |
| M2 | medium | The title comparison on the final settings has no task. | Fixed in 2.2, before the deletion in 2.5. |
| M3 | medium | Old checks are removed before the new ones are wired. | Fixed: wiring is 3.4, the trim is 3.5; the requirement is 2.1. |
| M4 | medium | Nothing runs the new `pr-title` script. | Fixed in 2.4. |
| L1 | low | No test for the harness paths' component selection. | Fixed in 4.1. |
| L2 | low | The docstring of `scripts/agent_rules.py` goes stale. | Fixed in 3.5. |
| L3 | low | `docs/documentation-site.md` is missing. | Fixed in 5.1. |
| L4 | low | The "plain Python" comments go stale. | Fixed in 3.4. |
| L5 | low | The live run needs a fresh session. | Fixed in 1.2: only the timeout does. |
| L6 | low | The pull request text and evidence have no task. | Fixed in 6.3. |

Ten minor fixes reopen the review.

### Round 2 — verdict: approve (0 critical, 0 high, 0 medium, 2 low)

All ten round 1 findings are resolved.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| N1 | low | The "only `commitlint.py`" case loses its input when 2.5 deletes the file. | Fixed: the case uses a stand-in. |
| N2 | low | The contract suite starts a harness tool too, so `tooling.verify-tests` needs `harness.node`. | Fixed in 2.1 and in design D10. |

Approved content: tasks sha256 555e7b53d9172bcfa0faaf28e5637eeb46e9fe8e1f632b255ea2312e250da6e6 — re-pointed after the non-triggering fixes N1 and N2

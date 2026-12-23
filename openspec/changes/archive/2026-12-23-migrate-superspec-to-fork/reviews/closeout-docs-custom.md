# Review record: closeout-docs — custom

- Artifact: `closeout-docs` (the main specs synced by the archive, the two retired specs and the new wrapper page)
- Reviewer: custom (Opus 5.6, medium), named by the owner for this session
- Preset: custom (Opus 5.6, medium)
- Cap: 5 rounds per reviewer per pass
- Upstream hashes: none (the closeout documentation's upstream set is `none` per the review gate)

## Pass 1

### Round 1 — approve

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | low | `github-project-automation` and `docs/github-project-setup.md` still describe a draft pull request opened for planning review; older than this change, and the status effect they describe is still right | not changed here: the board switch-over reworks these texts |
| 2 | low | superspec-workflow sends a local need to the policy, a hooked rule or the configuration, while tracked work also has its page | kept: superspec-tracker-intake names that page as its home |

Reviewer's verification: old spec plus delta equals the new spec for all six, by script; every requirement of the two
retired specs is listed as removed; the Purpose of superspec-tracker-intake matches `apply.md`. Compared the specs with
the configuration, the policy, the hooked rules and the docs, and ran the specs validation, the site and agent-file
checks and the rule engine's checks.

Approved content: openspec/specs/agent-guidance-layout/spec.md sha256 c0599dd80ce4b793526d637f615db9b5e6c077466963a0be68fb23b9884356da
Approved content: openspec/specs/documentation-site/spec.md sha256 d4dfccb26ffdbbc176963ff2929c97c6ee171115e0ef99457d87aee49fa5e96d
Approved content: openspec/specs/hooked-rule-delivery/spec.md sha256 97b6d4d830f3781d2c8c853f62b8365318283ede26bedcab563f93032b0a3cb4
Approved content: openspec/specs/openspec-skills-delivery/spec.md sha256 d3b953e98d791135359d67e533b488f9f68c1a81156fb3070f576b7eb96bfda3
Approved content: openspec/specs/superspec-tracker-intake/spec.md sha256 a1fa0a54b2474b9442c17cf213ef439f9efba3558270cdf9fdfb155fec389bd1
Approved content: openspec/specs/superspec-workflow/spec.md sha256 534a1cdd51fc9961a6e2d7a659d54f47f712a3a3d880e8c2b441c3760559c2c6

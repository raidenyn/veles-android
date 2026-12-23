# Review record: closeout-docs — custom

- Artifact: `closeout-docs` (the four main specs synced by the archive: agent-guidance-layout, ci-pipeline,
  commit-conventions, hooked-rule-delivery)
- Reviewer: custom (Opus 5.6, medium), named by the owner for this session
- Preset: custom (Opus 5.6, medium)
- Cap: 5 rounds per reviewer per pass
- Upstream hashes: none (the closeout documentation's upstream set is `none` per the review gate)

## Pass 1

### Round 1 — approve

| Severity | Finding | Disposition |
|---|---|---|
| medium | agent-guidance-layout, "Negative tests": the cases for a wired `SubagentStop` hook and for the `Stop` entry read against the wiring that hooked-rule-delivery requires; the phrase is older than this change | deferred: the next change of the migration removes the engine entries these cases describe and rewrites the requirement |
| medium | component-versioning calls the docs checks "plain Python"; the docs node now also runs the Node lint | fixed in the main spec: the reason is now only that the checks do not use Gradle; the rule is unchanged |
| low | `docs/ci.md` gives the same stale reason | fixed the same way |
| low | commit-conventions, "Git-generated messages in the local hook", omits `amend! …`, which the hook accepts, as the old validator did | deferred: to be added when that requirement is next modified |

Reviewer's verification: compared HEAD, the synced files and the deltas requirement by requirement; all 8 MODIFIED and
the 1 ADDED requirement equal their delta text, the renamed requirement exists only under its new name, no scenario is
lost or duplicated, no other requirement, title or Purpose changed and no delta header remains. Ran the validator in
both modes on the specified cases, the instruction-file lint, `check_agent_files.py`, `check_site.py` and each tool's
`check`. No raw angle brackets outside code spans and no project, board or issue identifier.

The two fixes are in files outside the reviewed four, so the approved hashes are those the reviewer saw.

Approved content: openspec/specs/agent-guidance-layout/spec.md sha256 7efd50ffc90f0bbaa7e02c62b11b8aff9e1f710faa878439afdfc82a079b6733
Approved content: openspec/specs/ci-pipeline/spec.md sha256 a4b7c1a2fa58dc90afeb24417f21647ed51db48d10ef665a45579518067b157a
Approved content: openspec/specs/commit-conventions/spec.md sha256 7b94f5857b8d4ce137983ddf9814d67aefe400ab616dcd449304180041b04a03
Approved content: openspec/specs/hooked-rule-delivery/spec.md sha256 dd68dade69c9a9315eebcd93aa04a98cbfbdea9d84ea755b0ddec062c7dde516

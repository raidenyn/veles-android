# Review record: specs — reviewer custom (Opus 5.6, medium)

Preset: custom (Opus 5.6, medium), named by the owner for this session.
Upstream inputs:
- brainstorm.md sha256 614fd6fe7c3b7ab6524911bb34b3c030983c41b7d90c48c9e913dcb4df184a48
- proposal.md sha256 054d4db216e8a9fa24352cd5cf5ea23d769df025344b93ec80e186e31b26f5fd
- design.md sha256 39503e122aeb0fd5e03e852280273a594b43920b52e9ce11a1d13f4869df442b

Cap: 5 rounds per reviewer per pass.

## Pass 1

### Round 1 — verdict: approve (0 critical, 0 high, 5 medium, 4 low), all files in one review

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | medium | `ship-resume.md` is an entry point, not a procedure. | Fixed, in the design too. |
| 2 | medium | The example note uses an outcome the fork does not have. | Fixed: `clean`. |
| 3 | medium | Several Migration notes name the wrong home or misstate the fork. | Fixed. |
| 4 | medium | Reports of a blocker and at a stop are lost silently. | Fixed: in the ship rule; the polling interval is named as dropped. |
| 5 | medium | Requests of people without write access are no longer reported. | Fixed: policy row and scenario. |
| 6 | low | The schema's monitoring accepts an empty list of checks. | Fixed: clause in the ship rule. |
| 7 | low | A rejected push after a local merge loses its handling. | Fixed. |
| 8 | low | Tests may name a deleted rule. | Fixed: scenario allows it. |
| 9 | low | CI cannot compare the reminder with the template. | Fixed: checked at migration and update. |

The reviewer asked for no new round. Each hash is of the text after these fixes.

#### specs/agent-guidance-layout/spec.md

Approved content: specs/agent-guidance-layout/spec.md sha256 c25a1afeeead0e2131b9664e2a918e5b3d99674aded1d90c44d183e5e4aeb76a — re-pointed after the non-triggering fixes above

#### specs/documentation-site/spec.md

Approved content: specs/documentation-site/spec.md sha256 85a9cd5ffb31939df5f860484d6c0edc4281dd8f9b71782f64256ca8fadb90fa — re-pointed after the non-triggering fixes above

#### specs/hooked-rule-delivery/spec.md

Approved content: specs/hooked-rule-delivery/spec.md sha256 e53074cd786f5a32aab3de8b3f7b35b619d8fd90e8ec5a03553ac3415cb1f3ba — re-pointed after the non-triggering fixes above

#### specs/openspec-skills-delivery/spec.md

Approved content: specs/openspec-skills-delivery/spec.md sha256 74fd1f2d9732cb79a541041fa9763395832e5ac92ff7d2a2e4dfa1db5bfcedaa — re-pointed after the non-triggering fixes above

#### specs/superspec-closeout/spec.md

Approved content: specs/superspec-closeout/spec.md sha256 088a98dfccac8be1875c313d67edb652211f79df51f2d7977eed76b32b62d9cb — re-pointed after the non-triggering fixes above

#### specs/superspec-review-gate/spec.md

Approved content: specs/superspec-review-gate/spec.md sha256 efa88d6288a99b8120b4b271b521eccaa438745ee1f35fbc5ecb11873b05a731 — re-pointed after the non-triggering fixes above

#### specs/superspec-tracker-intake/spec.md

Approved content: specs/superspec-tracker-intake/spec.md sha256 674f918a645b9b3f6398bd3a1c787def881671631a2b2ef0ccc5aedd44bd47b0 — re-pointed after the non-triggering fixes above

#### specs/superspec-workflow/spec.md

Approved content: specs/superspec-workflow/spec.md sha256 c1efa79675a16bfc3a985b152142e30f403524bd3380a1a7e4419103b6368148 — re-pointed after the non-triggering fixes above

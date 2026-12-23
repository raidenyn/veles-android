# Review record: specs — reviewer custom (Opus 5.6, medium)

Preset: custom (Opus 5.6, medium), named by the owner for this session.
Upstream inputs:
- brainstorm.md sha256 614fd6fe7c3b7ab6524911bb34b3c030983c41b7d90c48c9e913dcb4df184a48
- proposal.md sha256 054d4db216e8a9fa24352cd5cf5ea23d769df025344b93ec80e186e31b26f5fd
- design.md sha256 e08fd63ef62a0acf4819347bdb541e4efd2abce5516e80d46d573697844c9422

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

Approved content: specs/hooked-rule-delivery/spec.md sha256 f6d1d526c253ee0abc50be6387f9818520b03bc6e29cc720bfb4b0f228c663aa — re-pointed after the non-triggering fixes above

#### specs/openspec-skills-delivery/spec.md

Approved content: specs/openspec-skills-delivery/spec.md sha256 74fd1f2d9732cb79a541041fa9763395832e5ac92ff7d2a2e4dfa1db5bfcedaa — re-pointed after the non-triggering fixes above

#### specs/superspec-closeout/spec.md

Approved content: specs/superspec-closeout/spec.md sha256 088a98dfccac8be1875c313d67edb652211f79df51f2d7977eed76b32b62d9cb — re-pointed after the non-triggering fixes above

#### specs/superspec-review-gate/spec.md

Approved content: specs/superspec-review-gate/spec.md sha256 efa88d6288a99b8120b4b271b521eccaa438745ee1f35fbc5ecb11873b05a731 — re-pointed after the non-triggering fixes above

#### specs/superspec-tracker-intake/spec.md

Approved content: specs/superspec-tracker-intake/spec.md sha256 7b1f7e5cc7fcd2464082234df30e132f12cd5baf9843f16d9f172b5198b06bbc — re-pointed after the non-triggering fixes above

#### specs/superspec-workflow/spec.md

Approved content: specs/superspec-workflow/spec.md sha256 ff02bf73ae3e465f39e2b617bc9fb968fa42b35cfb88928748113cf169a41062 — re-pointed after the non-triggering fixes above

## Pass 2 — after the final branch review, on the diff of design.md and specs/

### Round 1 — verdict: approve (0 critical, 0 high, 0 medium, 3 low)

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | low | Design D2 omits that any other failing check is listed. | Fixed. |
| 2 | low | The device run reads as unconditional. | Fixed. |
| 3 | low | The live run must cover the verify moment to be claimed. | Covered: a session after the fix received the rule at verify. |

Approved content: specs/agent-guidance-layout/spec.md sha256 c25a1afeeead0e2131b9664e2a918e5b3d99674aded1d90c44d183e5e4aeb76a — re-pointed after the non-triggering fix 2

Approved content: specs/documentation-site/spec.md sha256 85a9cd5ffb31939df5f860484d6c0edc4281dd8f9b71782f64256ca8fadb90fa — re-pointed after the non-triggering fix 2

Approved content: specs/hooked-rule-delivery/spec.md sha256 f6d1d526c253ee0abc50be6387f9818520b03bc6e29cc720bfb4b0f228c663aa — re-pointed after the non-triggering fix 2

Approved content: specs/openspec-skills-delivery/spec.md sha256 74fd1f2d9732cb79a541041fa9763395832e5ac92ff7d2a2e4dfa1db5bfcedaa — re-pointed after the non-triggering fix 2

Approved content: specs/superspec-closeout/spec.md sha256 088a98dfccac8be1875c313d67edb652211f79df51f2d7977eed76b32b62d9cb — re-pointed after the non-triggering fix 2

Approved content: specs/superspec-review-gate/spec.md sha256 efa88d6288a99b8120b4b271b521eccaa438745ee1f35fbc5ecb11873b05a731 — re-pointed after the non-triggering fix 2

Approved content: specs/superspec-tracker-intake/spec.md sha256 7b1f7e5cc7fcd2464082234df30e132f12cd5baf9843f16d9f172b5198b06bbc — re-pointed after the non-triggering fix 2

Approved content: specs/superspec-workflow/spec.md sha256 ff02bf73ae3e465f39e2b617bc9fb968fa42b35cfb88928748113cf169a41062 — re-pointed after the non-triggering fix 2

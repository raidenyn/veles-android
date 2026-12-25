## MODIFIED Requirements

### Requirement: Case-specific evidence
Freeze and discard rows MUST additionally carry the forced trace, `chrome.tabs` observations, the
immediate clear of the badge and of the generation record (observed with at least one live code
before the transition, so that the badge was not empty), the old port generation's invalidation before queued
events, old-port closure with no host process, and the fresh-host re-pull with unexpired records
present and expired records absent. Reconnect and restart rows MUST carry evidence of fresh keys, and
restart rows fresh handles. Closure rows MUST carry evidence that no host process remains. The
offscreen-copy row MUST carry the correlated clipboard transition.

#### Scenario: Freeze row incomplete
- **WHEN** a freeze or discard row lacks the badge-clear or the retained/expired fixture result
- **THEN** the validator rejects it

#### Scenario: Closure without process evidence
- **WHEN** a closure row lacks the no-host-process evidence
- **THEN** the validator rejects it

## MODIFIED Requirements

### Requirement: Successful-authentication metadata
An endpoint MUST update its successful-authentication metadata (`lastSeen`, and on Chrome the
persisted platform hint) only after `session_open`, and only for the authenticated peer of
the current session generation. A transport-level connect, a partial or failed
authentication, or a stale session's completion MUST NOT update either value. For a Chrome
record still in `pending`, a successful authentication MUST verify and check `pendingContext`
but MUST write neither value. Chrome MUST discard the persisted platform hint, and nothing else of the record, when
the phone could not be reached at it: after three automatic attempts that all failed that way, or after one attempt
that the user started. A failure of the local Bluetooth radio, adapter, permission or bridge MUST NOT discard it. Where a failed connect cannot
tell an unreachable phone from a radio that is off, Chrome MUST discard the hint only after a phone search started.

#### Scenario: Success updates metadata
- **WHEN** a session reaches `session_open` for a non-pending record
- **THEN** the peer's `lastSeen` is updated, and on Chrome the platform hint is replaced

#### Scenario: Pending record unchanged
- **WHEN** a recovery session reaches `session_open` for a `pending` Chrome record
- **THEN** the record keeps `lastSeen = null`, no hint, and its pending fields

#### Scenario: Failure leaves metadata untouched
- **WHEN** a connection reaches the transport level but authentication fails, or a stale
  generation completes late
- **THEN** neither `lastSeen` nor the platform hint changes

#### Scenario: Unreachable address is discarded
- **WHEN** three automatic attempts end because the phone did not answer at the platform hint
- **THEN** the hint is gone, and the peer's key, state and `lastSeen` are unchanged

#### Scenario: Radio is off
- **WHEN** three automatic attempts end because Bluetooth is off
- **THEN** the hint is unchanged

#### Scenario: Radio is off and the connect does not say so
- **WHEN** connects fail as an unreachable phone does and the following search finds Bluetooth off
- **THEN** the hint is unchanged

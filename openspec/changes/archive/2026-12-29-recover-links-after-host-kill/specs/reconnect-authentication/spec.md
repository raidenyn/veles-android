## MODIFIED Requirements

### Requirement: Phone identity check at the client
The client MUST verify the phone using only the identity public key it has stored for the
installation id in the phone hello. If that id is unknown, or differs from the peer the
client is connecting to, the client MUST abort with the generic failure. Every unsuccessful
authentication MUST produce the same reason-free client state ("could not authenticate —
re-pair required"), never a revocation-specific state. One exception
concerns when the client shows it: the first `preauth_reject` of a phone in automatic recovery on
one native port MUST lead to new attempts and no failure state yet, because the phone also sends
it for a new hello on a link that the operating system kept open.

#### Scenario: Phone identity mismatch
- **WHEN** the phone hello names an untrusted installation id, or one that differs from the
  selected peer
- **THEN** the client aborts, sends no signature, and shows the generic failure state

#### Scenario: Revoked peer on the client
- **WHEN** the client's reconnect ends in `preauth_reject` because the phone deleted its
  record
- **THEN** the client shows the same generic failure state as for any other authentication
  failure, at once after a connect by the user, and at the second rejection in automatic recovery

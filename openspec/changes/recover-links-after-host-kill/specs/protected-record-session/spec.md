## MODIFIED Requirements

### Requirement: Chrome recovery succeeds only after authentication
A Chrome bounded-recovery attempt MUST count as successful, and renew the peer's allowance,
only after the authentication gate opens and the session class is fixed. A transport-level
connect MUST NOT count as success, and an authentication failure MUST consume the attempt, with
one exception: the first `preauth_reject` of a peer in automatic recovery on one native port MUST
renew the peer's allowance once, because the phone refuses a new session on a link that
the operating system kept from an earlier host or page, and closes that link.

#### Scenario: Recovery requires authentication
- **WHEN** BLE reconnect succeeds repeatedly but signature or confirmation verification fails
  each time
- **THEN** each failure consumes one attempt, and recovery stops at the bound

#### Scenario: Old link refused the session
- **WHEN** a recovery attempt gets a link that the operating system kept, the phone answers with
  `preauth_reject` and closes the link, and the next attempt authenticates
- **THEN** the recovery is successful, also when the refused attempt was the last of the allowance

#### Scenario: Phone rejects every session
- **WHEN** the phone answers each recovery attempt on one native port with `preauth_reject`
- **THEN** the first one renews the allowance, each later one consumes one attempt, and recovery
  stops at the bound

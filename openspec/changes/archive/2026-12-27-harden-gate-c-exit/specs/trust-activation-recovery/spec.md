## MODIFIED Requirements

### Requirement: Durable activation exchange
After enrollment, the endpoints MUST run prepare, commit, `activation_complete` and
`activation_ack` through the OTP-04/05 stores with durable `pending`, `committed_waiting_ack`
(phone) and `active_activation_pending` (Chrome) records. The activation verifier MUST accept a
proof only from a session-bound proof registry filled by the pairing machine or a recovery
session. `pending` and `committed_waiting_ack` records MUST authorize only the activation
exchange.

#### Scenario: Successful activation
- **WHEN** all four messages are exchanged
- **THEN** the phone record is `active`, the Chrome record is `active_activation_pending`, and
  the Chrome record upgrades to `active` on its next reconnect

#### Scenario: Wrong proof
- **WHEN** a prepare, commit, `activation_complete` or ack MAC does not verify, on the pairing
  connection or in a recovery session
- **THEN** the record does not advance, the endpoint that checked it deletes its record when it is
  incomplete (`pending`, `committed_waiting_ack` or `active_activation_pending`), a fully `active`
  record is not touched, and the session ends

#### Scenario: Record type that pairing does not allow
- **WHEN** an authenticated record on the pairing connection has a known type, valid for its direction,
  that pairing does not allow
- **THEN** the endpoint deletes the incomplete record of this enrollment and the connection ends

#### Scenario: Error record on the pairing connection
- **WHEN** an authenticated `app_error` arrives on the pairing connection
- **THEN** the connection ends, the phone deletes the incomplete record of this enrollment, and the
  extension deletes its `pending` record only for `enrollment_rejected`

#### Scenario: Record that does not open
- **WHEN** a record on the pairing connection fails its authentication, or the record codec refuses its type,
  direction or length
- **THEN** the connection ends and the incomplete record is kept for the recovery

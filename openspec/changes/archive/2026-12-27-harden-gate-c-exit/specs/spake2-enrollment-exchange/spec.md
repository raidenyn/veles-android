## ADDED Requirements

### Requirement: Pairing key erasure has a time limit
Within 1 second after the enrollment connection is lost, each endpoint MUST have erased its SPAKE2 state, shared secret and
enrollment keys and closed the core handle, also when a trust store operation of the pairing has not returned, and
also when the pairing was cancelled before the loss. A result that arrives later MUST NOT install a key or send a frame.

#### Scenario: The trust store hangs while the keys are derived
- **WHEN** the link is lost while the trust store does not return the own identity
- **THEN** within 1 second no key of this pairing is held, and none is installed when the store answers

#### Scenario: Cancel while the store hangs
- **WHEN** the user cancels a pairing in the extension while a trust store operation hangs, and the link is lost
- **THEN** the keys are erased within 1 second, and the pending record is deleted when the store answers

### Requirement: The timed erasure keeps the other guarantees
The timed erasure MUST NOT delete a pending trust record and MUST NOT end the protection against a concurrent revocation of
that peer. On the phone it MUST give back the pairing's place in the operation limit.

#### Scenario: The next pairing on the phone
- **WHEN** a pairing operation on the phone hangs after its link was lost
- **THEN** a pairing with another computer can start

#### Scenario: The pending record is written late
- **WHEN** the link is lost while the pending record is being written, and the write ends after the erasure
- **THEN** the record is kept for recovery, no prepare record is sent, and no fingerprint is shown

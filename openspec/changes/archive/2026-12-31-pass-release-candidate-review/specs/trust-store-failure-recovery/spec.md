## MODIFIED Requirements

### Requirement: Peer rejections are narrow
Each trust repository MUST classify failures at one choke point by what failed. A peer rejection
MUST be only a failure raised by an operation's own explicit peer-level checks (record missing,
wrong state, no room for one more peer) or by the generation and revocation fences.

#### Scenario: Missing record
- **WHEN** an operation names a peer whose record does not exist
- **THEN** the failure is a peer rejection

#### Scenario: Chrome's trust store is full
- **WHEN** Chrome's trust store holds 256 valid peers and another phone is enrolled
- **THEN** that enrollment is refused as a peer rejection, the store is unchanged, and the sessions and codes of other phones stay

#### Scenario: Room after expired records
- **WHEN** the store holds 256 records and one of them is a pending record whose time is over
- **THEN** the new phone is stored

# protocol-limit-conformance Specification

## Purpose

Every component accounts for each limit of the protocol and tests it at the boundary.

## Requirements

### Requirement: Each component accounts for every protocol limit
For the phone, the extension and the native host, a test MUST compare each limit in `protocol/v1/limits.json` that the
component enforces with the constant that the enforcing code uses. The test MUST name every other limit with the
component that owns it, and MUST fail for a limit that it does not name.

#### Scenario: A limit differs
- **WHEN** an enforcing constant differs from the protocol's value
- **THEN** the test of that component fails and names the limit

#### Scenario: A limit is added to the protocol
- **WHEN** `limits.json` gets a new name
- **THEN** the test of each component fails until the name is assigned

### Requirement: Limits are tested at the boundary
For each limit that a component enforces, tests MUST show the specified result on both sides of the limit, where the component
can reach both. Time limits MUST be tested with an injected clock.

#### Scenario: Largest or smallest size or count
- **WHEN** a component receives input exactly at a maximum or minimum, and then one step beyond it
- **THEN** it accepts the first and refuses the second with the specified result, and other phones or computers are not affected

#### Scenario: Timeout or window
- **WHEN** the clock is 1 ms before a timeout or the end of a window, and then at it
- **THEN** the state still holds in the first case and has ended in the second

#### Scenario: Minimum interval
- **WHEN** a sender tries 1 ms before a minimum interval ends, and then at its end
- **THEN** it does not send in the first case and may send in the second

#### Scenario: Limits with their own rule
- **WHEN** the OTP lifetime or the cleanup after a disconnect is tested
- **THEN** the event is there at 599.000 s and gone at 599.001 s, as `otp-delivery-buffer` says, and the cleanup is done before its limit

#### Scenario: Limit that evicts
- **WHEN** one more entry is added to a full buffer that evicts
- **THEN** the oldest entry is dropped and the new one is kept

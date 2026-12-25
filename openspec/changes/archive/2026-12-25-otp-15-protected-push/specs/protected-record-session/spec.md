## MODIFIED Requirements

### Requirement: Authorized records without a handler fail closed
An authorized record type with no registered handler MUST end the session with `app_error`
`protocol_violation`. Production builds install a handler for the pull records: `pull_request`
(0x0200) and `event_ack` (0x0204) on the phone, `pull_events` (0x0202) and `phone_policy_state`
(0x0207) in Chrome. The production extension also has a handler for `push_event` (0x0203). The removal handler for `removal_request` (0x0205) and `removal_response`
(0x0206) is installed in production builds and handles only those two types. Activation records
MUST be handled by the activation handler in the classes the protocol allows; when no activation
handler is registered they MUST end the session with `protocol_violation`. Classes that do not
allow them are covered by the record and class authorization requirement.

#### Scenario: Release build has no application handler
- **WHEN** an engine that was built without a handler for `push_event` receives an authorized one in a `full` session
- **THEN** it sends `app_error` `protocol_violation`, closes, and erases keys

#### Scenario: Push in a production build
- **WHEN** a production build of the extension in a `full` session receives an authorized `push_event`
- **THEN** the delivery handler merges and acknowledges it

#### Scenario: Pull in a release build
- **WHEN** a release build of the phone app in a `full` session receives an authorized `pull_request`
- **THEN** the pull handler answers it

#### Scenario: Removal record in a release build
- **WHEN** a release build in a `full` session receives `removal_request`
- **THEN** the removal handler handles it per the mutual-removal requirements

#### Scenario: Activation record in an allowed class
- **WHEN** an `activation_recovery` or `full_pending_peer` session receives an authorized
  activation record and the activation handler is registered
- **THEN** the activation handler receives it with the session context and answers per
  OTP2-STA-010b

#### Scenario: Activation record without a handler
- **WHEN** an activation record arrives and no activation handler is registered
- **THEN** the receiver sends `app_error` `protocol_violation`, closes, and changes no trust
  state

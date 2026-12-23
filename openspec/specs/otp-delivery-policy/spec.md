# otp-delivery-policy Specification

## Purpose

The three delivery policies, their persistence and default, and the check immediately before every transfer.

## Requirements

### Requirement: Delivery policies
The phone MUST support exactly three delivery policies. `Unlocked only` MUST allow delivery only while the
phone is interactive and unlocked. `Display on` MUST allow it while the phone is interactive, also on the
lock screen. `Always` MUST allow it in every state. A phone MUST count as unlocked only when no lock screen is
showing and the device is not locked. When the phone state cannot be read, it MUST count as not interactive
and locked.

#### Scenario: Policy table
- **WHEN** each policy is evaluated for display off and locked, display off and unlocked, display on and
  locked, and display on and unlocked
- **THEN** `Unlocked only` allows only the last, `Display on` allows the last two, and `Always` allows all four

#### Scenario: Phone state unreadable
- **WHEN** reading the phone state fails
- **THEN** `Unlocked only` and `Display on` block delivery

### Requirement: Stored policy with a safe default
The selected policy MUST persist across process restarts, in the minified release build as well as in debug
builds. When none was selected, or the stored value is
unreadable or unknown, the policy MUST be `Unlocked only`.

#### Scenario: First use
- **WHEN** no policy was ever selected
- **THEN** the policy is `Unlocked only`

#### Scenario: Release build
- **WHEN** a setting is changed in the minified release build and the app is restarted
- **THEN** the changed setting is read back and the app does not crash

#### Scenario: Unknown value
- **WHEN** the settings hold a policy number this version does not know
- **THEN** the policy is `Unlocked only`

### Requirement: Check immediately before every transfer
Every request for events, for all recent events or for one event id, MUST evaluate the current policy, the
current phone state and expiry at the time of that request, never at receipt. The answer MUST distinguish
sharing disabled, blocked by policy, and eligible. An eligible answer with no events MUST be distinct from a
blocked one. A blocked answer MUST carry the policy and the observed phone state and MUST contain no event.

#### Scenario: Blocked, then unlocked
- **WHEN** an OTP is matched while the phone is locked under `Unlocked only`, a request is made, and the phone
  is unlocked before expiry and asked again
- **THEN** the first answer is blocked and the second contains the event with its reduced remaining lifetime

#### Scenario: Locked after receipt
- **WHEN** an OTP is matched while the phone is unlocked and the phone is locked before the request
- **THEN** the answer is blocked under `Unlocked only`

#### Scenario: Policy changed
- **WHEN** the policy changes from `Unlocked only` to `Always` while the phone is locked
- **THEN** the next request is eligible

#### Scenario: One event reference
- **WHEN** an event id is requested after that event expired, was evicted, or was never known
- **THEN** the answer is eligible with no event

#### Scenario: Eligible and empty
- **WHEN** the policy allows delivery and nothing is retained
- **THEN** the answer is eligible with no events, not blocked

#### Scenario: Sharing disabled
- **WHEN** events are requested while sharing is disabled and the policy would block as well
- **THEN** the answer is sharing disabled

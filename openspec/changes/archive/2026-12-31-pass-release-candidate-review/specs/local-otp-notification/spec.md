## ADDED Requirements

### Requirement: The notification is at least as private as the bank's one
The Veles notification for a matched message, and the one that replaces it after a copy, MUST have the stricter lock screen visibility of
the bank's notification and of Veles' own default. Secret is stricter than private, and private is stricter than public.

#### Scenario: Bank hides its message
- **WHEN** a bank message with secret visibility is matched
- **THEN** the Veles notification has secret visibility

#### Scenario: After a copy
- **WHEN** the user copies the code from that notification and Veles posts it again
- **THEN** it still has secret visibility

#### Scenario: Bank message is public
- **WHEN** a bank message with public visibility is matched
- **THEN** the Veles notification keeps the default visibility

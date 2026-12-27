## ADDED Requirements

### Requirement: The answer of the bridge decides at the time limit
The page MUST wait at least 5 seconds longer for a connect or a send than the 30 seconds in which the bridge must answer. An
answer of the bridge that arrives in this time MUST be used as a normal answer. After its own time limit the page MUST
accept one late error for the request without an effect, and MUST treat a late success as a protocol violation.

#### Scenario: Success just after 30 seconds
- **WHEN** the bridge reports a connected phone 30.5 seconds after the page asked
- **THEN** the page uses the link, and the other phones stay connected

#### Scenario: Error just after 30 seconds
- **WHEN** the bridge reports a timeout 30.5 seconds after the page asked
- **THEN** the page shows this error for the phone, and the other phones stay connected

#### Scenario: The bridge does not answer
- **WHEN** no answer arrived 35 seconds after the page asked
- **THEN** the request ends with a timeout

## MODIFIED Requirements

### Requirement: Reset only when trust cannot be read
The page MUST offer to reset this computer's pairing data only while the trust store is unusable. The offer MUST tell the
user to reload the page first, because a temporary failure looks the same. The page MUST ask for a
confirmation that says that every phone must be paired again. It MUST NOT reset without that confirmation.

#### Scenario: Trust store is healthy
- **WHEN** the trust store can be read
- **THEN** the page offers no reset

#### Scenario: Trust store is corrupt
- **WHEN** the trust store cannot be read and the user confirms the reset
- **THEN** pairing works again without reloading the page

#### Scenario: Temporary failure
- **WHEN** the trust store failed once and the user follows the advice to reload the page
- **THEN** the remembered phones are there again and nothing was reset

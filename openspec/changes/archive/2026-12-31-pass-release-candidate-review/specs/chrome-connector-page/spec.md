## MODIFIED Requirements

### Requirement: The answer of the bridge decides at the time limit
The page MUST wait at least 5 seconds longer for a connect or a send than the 30 seconds in which the bridge must answer. An
answer of the bridge that arrives in this time MUST be used as a normal answer. After its own time limit the page MUST
accept one late error for the request without an effect, and MUST treat a late success as a protocol violation. A late error MUST pass the same checks as every message of
the bridge: both versions, the known fields, and, when the error names a handle, that it is the one of the request. One that fails a check, or a second one for the same request, is a protocol
violation. A message of an earlier port MUST be ignored.

#### Scenario: Success just after 30 seconds
- **WHEN** the bridge reports a connected phone 30.5 seconds after the page asked
- **THEN** the page uses the link, and the other phones stay connected

#### Scenario: Error just after 30 seconds
- **WHEN** the bridge reports a timeout 30.5 seconds after the page asked
- **THEN** the page shows this error for the phone, and the other phones stay connected

#### Scenario: The bridge does not answer
- **WHEN** no answer arrived 35 seconds after the page asked
- **THEN** the request ends with a timeout

#### Scenario: Late error with a wrong version
- **WHEN** an error for a request that timed out arrives with an unknown envelope or API version or with the handle of another phone
- **THEN** the page ends the connection to the bridge as for every malformed message

#### Scenario: Late error from an old port
- **WHEN** the bridge was started again and an error of the earlier port arrives
- **THEN** it changes nothing

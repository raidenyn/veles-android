# hostile-input-campaigns Specification

## Purpose

Seeded campaigns that feed malformed and hostile input to the product decoders, which must fail closed on every pull request.

## Requirements

### Requirement: Seeded campaigns run on every pull request of a component
The phone, the extension, the native host and the crypto core MUST each run campaigns with random and with changed valid
input against their decoders and state machines. The phone's MUST include its native library entry and the
extension's its WASM entry. A campaign MUST use a fixed seed and a fixed number of runs, and MUST print the
seed, the run number and the input when it fails. It MUST NOT depend on time.

#### Scenario: Same seed
- **WHEN** a campaign runs twice with the same seed and number of runs
- **THEN** it uses the same inputs and gives the same result

#### Scenario: A run fails
- **WHEN** an input breaks a rule of the campaign
- **THEN** the test fails and prints the seed, the run number and the input

### Requirement: Hostile input fails closed
For every campaign input a component MUST either accept a valid message or refuse it with a documented result. It MUST NOT
end with another failure or exceed a limit. A refused message MUST NOT create, activate or change a trust record; the only
deletions are those that `trust-activation-recovery` names for an incomplete record. After a terminal
result, the component MUST have erased its keys and MUST process nothing more.

#### Scenario: Changed message in a valid exchange
- **WHEN** one message of a valid pairing or reconnect exchange is changed
- **THEN** the endpoint that receives it does not complete the exchange, does not activate its record, and erases its keys

#### Scenario: Changed last acknowledgement
- **WHEN** only the final activation acknowledgement is changed
- **THEN** the phone does not activate its record, and the extension keeps its record for the recovery

#### Scenario: Random bytes at a decoder
- **WHEN** a decoder gets random bytes
- **THEN** it returns a value or the documented refusal

### Requirement: Shared malformed examples reach the product decoders
Each malformed example in `protocol/v1/fixtures/encoding.json` MUST run through the product decoder of the phone and of
the extension that reads this layout. An example that a side never decodes MUST be listed with the reason. A test
MUST fail for an example that is neither run nor listed.

#### Scenario: New malformed example
- **WHEN** an example with a new layout is added
- **THEN** the tests of both sides fail until it is run or listed

### Requirement: No conformance scenario stays deferred without a test
Each scenario of the session conformance inventory MUST run in the scenario runner, be asserted as engine behaviour, or name the tests of the
phone and of the extension that show it. A check MUST fail when a named test does not exist.

#### Scenario: Named test is renamed
- **WHEN** a test that a scenario names no longer exists
- **THEN** the conformance test fails and names the scenario

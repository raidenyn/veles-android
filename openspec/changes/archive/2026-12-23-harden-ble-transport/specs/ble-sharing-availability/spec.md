## MODIFIED Requirements

### Requirement: Advertising result decides capability
The real BLE advertising attempt of the current, still-open GATT server MUST decide whether
advertising is possible. A successful start
MUST publish `Advertising`. A start failure with `ADVERTISE_FAILED_FEATURE_UNSUPPORTED` MUST publish
`Unsupported`. Every other start-failure code, including unknown codes, MUST publish `Failed`. When
the adapter provides no LE advertiser, the phone MUST publish `Unsupported`. A successful start that
is reported after its GATT server closed MUST stop that server's advertisement.

#### Scenario: Controller cannot advertise
- **WHEN** the advertising start fails with `ADVERTISE_FAILED_FEATURE_UNSUPPORTED`
- **THEN** the availability is `Unsupported`

#### Scenario: Non-capability advertising failure
- **WHEN** the advertising start fails with `ADVERTISE_FAILED_DATA_TOO_LARGE`,
  `ADVERTISE_FAILED_TOO_MANY_ADVERTISERS`, `ADVERTISE_FAILED_ALREADY_STARTED`,
  `ADVERTISE_FAILED_INTERNAL_ERROR` or an unknown code
- **THEN** the availability is `Failed`

#### Scenario: Advertising starts
- **WHEN** the advertising start succeeds
- **THEN** the availability is `Advertising`

#### Scenario: Callback after the server closed
- **WHEN** an advertising success or failure callback arrives after the GATT server was closed
- **THEN** the published availability does not change, and a success also stops the advertisement of
  the closed server

#### Scenario: Late success while a new server runs
- **WHEN** the service was stopped during its advertising start, a new server started, and the
  success of the first server arrives
- **THEN** only the first server's advertisement is stopped, and the new server's advertisement and
  availability do not change

#### Scenario: No advertiser
- **WHEN** the GATT service is added but the adapter returns no LE advertiser
- **THEN** the availability is `Unsupported`

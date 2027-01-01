## MODIFIED Requirements

### Requirement: Sensitive state erasure
When pairing ends in any way, each endpoint MUST erase the code, SPAKE2 state, shared secrets
and enrollment keys, and MUST close the core handle. The Android and the Chrome wrapper of the core MUST also zero their own
buffers: the code and the command that carried it once the core took it, and each core response once its content was
copied, on success and on failure. Erasure is best effort in managed runtimes
and MUST claim no more than OTP-03 does.

#### Scenario: Success erasure
- **WHEN** activation completes
- **THEN** the holder of enrollment keys is zeroed and the code is gone on both sides

#### Scenario: Failure erasure
- **WHEN** pairing fails or is cancelled at any state
- **THEN** the same material is erased and the handle closed

#### Scenario: Wrapper buffers on success
- **WHEN** the wrapper started an exchange and received the enrollment keys
- **THEN** the command with the code and the original response of the core hold only zeros

#### Scenario: Wrapper buffers on failure
- **WHEN** the core refuses the start or answers with an error
- **THEN** the command with the code and the original response of the core hold only zeros

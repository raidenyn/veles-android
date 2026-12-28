# native-host-launch Specification

## Purpose
Which launch arguments the Native Messaging host accepts on each platform.

## Requirements

### Requirement: The parent window argument exists only on Windows
The native host MUST accept one well-formed `--parent-window=<handle>` argument on Windows, beside the allowed origin. On
every other platform it MUST refuse the argument in any form with exit code 2, before it reads input or uses Bluetooth.

#### Scenario: Windows launch by Chrome
- **WHEN** the host starts on Windows with an allowed origin and `--parent-window=123`
- **THEN** it answers `hello` with `ready`

#### Scenario: The argument on macOS
- **WHEN** the host starts on macOS or Linux with an allowed origin and `--parent-window=123`
- **THEN** it ends with exit code 2, writes nothing to its output, and writes one line to its error output

#### Scenario: Malformed handle on Windows
- **WHEN** the host starts on Windows with an empty, repeated or non-numeric handle
- **THEN** it ends with exit code 2

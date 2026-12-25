## MODIFIED Requirements

### Requirement: Manual copy
Except for the automatic copy that `otp-automatic-copy` defines, Chrome MUST copy a code to the clipboard only after
the user chose Copy on its card, and MUST copy exactly the code of that card. It MUST NOT copy a code whose lifetime ended. It MUST show whether the copy worked, and the message
MUST NOT contain the code. A failed copy MUST NOT change the history or a connection.

#### Scenario: Copy works
- **WHEN** the user chooses Copy on one of two cards
- **THEN** the clipboard holds that card's code as it is, letters and leading zeros included, and the card says "Copied"

#### Scenario: Clipboard refuses
- **WHEN** Chrome refuses the clipboard write
- **THEN** the card says that the copy failed, the code stays visible and the phone stays connected

#### Scenario: Code expired before the click
- **WHEN** the lifetime ended and the user chooses Copy before the card disappeared
- **THEN** nothing is copied and the page says that the code expired

#### Scenario: Pull without a click
- **WHEN** automatic copy is off and a pull returns new codes
- **THEN** the clipboard does not change

## MODIFIED Requirements

### Requirement: Single pairing window with an in-memory code
The phone MUST keep at most one pairing window open. Opening it MUST generate a random 128-bit
`pairing_id` and a six-digit code drawn uniformly from `000000`–`999999` by rejection sampling.
The window MUST last 300 s on a monotonic clock. The code MUST live only in memory, MUST NOT be
sent, logged, persisted or included in any exception text, and MUST be erased when the window
closes. The window MUST close by itself at its deadline, also when nothing reads it; while the phone
sleeps, this MAY happen when the screen next turns on or the user unlocks. A new window MUST get a new `pairing_id` and a new attempt budget.

#### Scenario: Second window refused
- **WHEN** a window is open and another open is requested
- **THEN** the request is refused and the open window is unchanged

#### Scenario: Window expiry
- **WHEN** 300 s of monotonic time pass after the window opened
- **THEN** the window is closed, the code and any core handles are erased, and a later
  `pairing_request` gets the generic rejection

#### Scenario: Code never observable
- **WHEN** a window is opened and closed in any way
- **THEN** no log line, exception message, `toString`, broadcast or notification contains the code

#### Scenario: Process death
- **WHEN** the process dies while a window is open
- **THEN** the window and code do not exist after restart

#### Scenario: Nobody looks at the window
- **WHEN** a window is opened, the user leaves the screen, no device sends a pairing frame, and the deadline passes
- **THEN** the code is erased and the records of connections kept for that window are gone, without any further access

#### Scenario: Old deadline, new window
- **WHEN** a window was cancelled, a new one was opened, and the deadline of the first one passes
- **THEN** the new window stays open with its code

### Requirement: Attempt budgets
The phone MUST allow at most 5 attempts per `pairing_id` and at most 5 attempts per rolling
300 s across all pairing IDs. The rolling budget MUST hold when sharing, Bluetooth or the app is
stopped and started again; only a restart of the phone MAY clear it. When the record of charged attempts cannot be
written, the attempt MUST be refused. When the record is damaged, 5 attempts MUST count as charged at that moment. After the per-ID budget is spent the window MUST stay open until
its expiry and any further attempt MUST get the generic failure. A verified `cB` or an explicit
cancel MUST close the window early. The code is one-use: any enrollment failure after a
verified `cB` needs a new window.

#### Scenario: Sixth attempt
- **WHEN** five attempts on one `pairing_id` have been charged and a sixth `pB` arrives
- **THEN** the phone answers `preauth_reject`, disconnects, and runs no SPAKE2 operation

#### Scenario: Rolling limit across IDs
- **WHEN** five attempts were charged within 300 s across one or more pairing IDs, and a new
  window is opened
- **THEN** an attempt in the new window within that interval gets the generic failure

#### Scenario: Cancel and new window
- **WHEN** a window is cancelled and a new one is opened
- **THEN** the new window has a new `pairing_id` and a fresh per-ID budget, with the rolling
  limit still applying

#### Scenario: Sharing restarts
- **WHEN** five attempts were charged, the user turns sharing or Bluetooth off and on, and opens a new window within 300 s
- **THEN** an attempt in the new window gets the generic failure

#### Scenario: App process ends
- **WHEN** five attempts were charged, the process of the app is killed, and a new window is opened within 300 s
- **THEN** an attempt in the new window gets the generic failure

#### Scenario: Other phones after a restart of sharing
- **WHEN** sharing was restarted and the first connection of the new service asks for pairing in an open window, and no rolling limit is reached
- **THEN** it gets a fresh `pA`, also when a connection of the earlier service had already received one

#### Scenario: Charge cannot be saved
- **WHEN** a valid `pB` arrives and the record of charged attempts cannot be written
- **THEN** the phone sends the generic failure and runs no SPAKE2 operation

#### Scenario: Damaged record
- **WHEN** the record of charged attempts cannot be read as valid
- **THEN** attempts are refused for 300 s and work again after that

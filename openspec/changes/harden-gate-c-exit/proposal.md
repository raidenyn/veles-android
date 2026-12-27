## Why

Real codes already travel from the phone to the browser, but nothing yet proves as a whole that the feature fails closed. An audit of the merged code found gaps: session keys can outlive a lost link, a failing clipboard can swallow the local notification, typed test text goes into backups, a valid late answer of the bridge can disconnect every phone, and hostile input is tested only by hand-picked cases. Gate C also has no matrix, so the release owner has nothing to accept. This change closes the gaps and collects the evidence, which unblocks the release review.

## What Changes

- **Key erasure after link loss (phone, extension)**
  - From: the phone's session and pairing keys, and the extension's pairing keys, are erased when the step that runs at that moment returns.
  - To: they are erased within 1 second, whatever that step does. Stopping sharing never waits without a limit.
- **Local notification (phone)**
  - From: a failing settings read or clipboard stops the notification, and the bank's own one is removed even when Veles cannot show its own.
  - To: the notification is posted anyway, and the bank's one stays when Veles cannot show its own.
- **Sharing failures (phone)**: an unexpected failure inside sharing ends sharing, not the app that watches notifications.
- **Backups and logs (phone, extension)**: typed test text, the raw-log setting and the sharing switch are excluded from backup and transfer. Checks refuse direct log calls in both products. The proof also covers sync storage, content scripts and release files.
- **Late answers of the bridge (extension)**
  - From: an answer that arrives just after the page's own timeout closes the bridge for all phones.
  - To: the page waits a little longer than the bridge, so the bridge's answer decides.
- **Incomplete trust records after hostile messages (phone, extension)**: a wrong activation proof, an authenticated record type that pairing does not allow, or an error record at the phone deletes the incomplete record in every place where the protocol's state table says so. Today some places keep it.
- **Pairing queue and reset text (extension)**: waiting pairing messages are bounded. The reset offer says to reload first.
- **Limits**: each component compares the limits that it enforces with the protocol's list, with tests at each limit and over it where it can be passed.
- **Hostile input**: seeded campaigns for the decoders and state machines of the phone, the extension, the bridge and the crypto core, through JNI and WASM too, on every pull request. The shared malformed examples reach the product decoders.
- **Crypto core**: no copy of the shared secret is left in freed memory.
- **Evidence tools**: the four open harness follow-ups are fixed.
- **Gate C**: a matrix, its validator, a runbook, a timing check for the locked phone with a debug-only command that the release guard keeps out of releases, a leak scan, the physical runs, an independent adjudication and the owner's decision. The owner's answers in `brainstorm.md` limit the runs: a swipe lock, no reboot, new cases plus one regression pass, three dropped cases.

No wire format, stored form or permission changes. No new dependency.

## Capabilities

### New Capabilities

- `gate-c-evidence-matrix`: the matrix, what a row needs, the timing and leak checks, and that only the owner accepts.
- `hostile-input-campaigns`: seeded campaigns and shared malformed examples against the product decoders.
- `protocol-limit-conformance`: named limits per component, compared with the protocol's list.
- `local-otp-notification`: when the local notification is posted and when the bank's one is removed.
- `sensitive-data-containment`: backup exclusions, log checks and secret memory of the crypto core.

### Modified Capabilities

- `protected-record-session`: adds the time limit for key erasure and for the shutdown; no conformance scenario may stay deferred.
- `spake2-enrollment-exchange`: adds the same limit for the pairing keys.
- `trust-activation-recovery`: says for which refused messages an incomplete record is deleted, as the contract requires.
- `ble-transport-hardening`: adds that an unexpected sharing failure ends sharing only.
- `chrome-connector-page`: adds the late-answer rule; the reset offer names the reload.
- `multi-peer-isolation`: adds the bound on waiting pairing messages.

## Impact

- `android/`: sharing, pairing, notification listener and handlers, backup rules, debug commands, tests, log check.
- `web-extension/`: port timer, pairing link, limits, reset text, lint rule, tests.
- `rust/veles-crypto/`, `native-bridge/host/`: secret memory, limit names, tests, fuzz driver in CI.
- `native-bridge/feasibility/scripts/`: follow-ups, their CI step and their entry in `.github/components.json`.
- `protocol/conformance/`: three scenarios point to the tests that run them.
- `docs/`: `docs/gate-c/`, `docs/checks/`, the runbook, `docs/evidence/gate-c/`, the site pages of the new capabilities.
- `.github/workflows/`: campaign and follow-up steps.

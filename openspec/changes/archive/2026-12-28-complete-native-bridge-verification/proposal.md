## Why

The native bridge was merged with its physical verification postponed. All 28 rows of its acceptance matrix are still `BLOCKED`: the driver has no phones, no view of the bridge's last output and no monitor for writes, and its source anchor refuses this repository. Until these cases have results, the owner has nothing to accept for the release gate. This change finishes the tools, runs the cases on both computers with two phones, and gives each item of the issue a result or an owner's exception.

## What Changes

- **Launch check of the bridge**
  - From: `--parent-window=<handle>` is accepted on every platform.
  - To: it is accepted on Windows only; elsewhere the bridge refuses to start with exit code 2.
  - Impact: none for Chrome, which sends it on Windows only.
- **Evidence files**: written completely, never over an existing file, and read back. The recorded manifest is what Chrome reads, not what the driver meant to write. Names and handles are replaced before a file is written.
- **Source anchor**: a symlink that stays inside the repository is bound by its link text. Any other symlink is still refused.
- **Driver**
  - phones, conditions and monitors come from a private configuration file;
  - a relay records the last output, its end and the exit code, as an extra run beside the normal one;
  - Windows: writes from the audit log, with control writes and a loss check; settings are restored;
  - macOS: a before/after comparison, with its own weaker result word;
  - windows and endpoints are checked while the bridge lives;
  - the phone's debug fixture shows MTU and arrived writes while it runs.
- **Cases**: stricter, never weaker. Every Chrome case really runs its window and endpoint checks.
- **Matrix**: a row can be `PASS`, `FAIL` or `EXCEPTION`, each with its proof. Only the owner's words close the matrix.
- **Results**: the runs, a ledger with one line for each item and platform, an adjudication by an agent that ran nothing.

No wire format, permission or stored form changes. No new dependency.

## Capabilities

### New Capabilities

- `native-bridge-acceptance`: how a physical case of the bridge is run, recorded, judged and accepted.
- `native-host-launch`: which command-line arguments the bridge accepts.

### Modified Capabilities

None.

## Impact

- `native-bridge/host/`: `src/host.rs` and its process tests; `scripts/` (driver, validator, matrix check, tests); `acceptance/` (cases, matrix, relay, Windows helpers).
- `android/`: the debug-only telemetry of the physical test fixture. No release code changes.
- `.github/workflows/`: the host's script tests run in CI; one message of the release workflow.
- `docs/evidence/native-bridge-acceptance/`, `docs/dev/specs/`, `docs.json`, the two pages that point to this issue.
- Both home computers and both phones, for the runs. Settings are restored.

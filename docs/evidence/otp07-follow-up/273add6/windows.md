# Windows connector matrix (#127)

Identities are in [manifest.json](manifest.json). Computer: the home PC. Two physical phones, A and B,
paired with a test Chrome profile; the production Native Messaging host, built for the development
extension id. Run folders are under [windows/](windows/); rows of earlier commits are under
[../83d35ae/](../83d35ae/) and [../72aa368/](../72aa368/). No computer was restarted.

The logs are redacted. `judgement.json` is the tool's verdict on the raw log and holds the raw log's
hash. "Clean" means: no contract violation, no crossed record, no repeated `send`, no request ended
twice and no post before `ready`.

## Fixture, what is real and what is made

- Phones, radio, host process, Chrome, toolbar clicks and link releases are real.
- A debug peer and a `connect` to a device that never answers make the pending request in F3.
- F4 "unusable address" writes a macOS-shaped address into storage.
- F5 replays real, recorded events late; the lateness is injected.

## Setup: the tool changes nothing a user sees

`83d35ae/windows/{tap,no-tap}`: page texts are identical, and the phones' transport events have the
same kinds and counts. Where two phones act at once, their order differs, and differs the same way
between two sessions without the tool.

## F2: errors of the actual host

| Row | Runs on | Result | What the page showed, and recovery |
|---|---|---|---|
| No host registered | `83d35ae/windows/no-host` | PASS | "Native bridge not installed"; Retry after registration reaches ready and both phones return |
| No common API version | `83d35ae/windows/no-common-version` | PASS | "Update required"; `incompatible_api`, fatal, stage `negotiation`; host exit 3; no Bluetooth request. The only shape violation is the `api_versions` value the run sends on purpose. The extension of this row is a scratch build that offers only API 2 |
| Radio off, two links | `83d35ae/windows/radio-off-links`, `273add6/windows/radio-off-links` | PASS | Bluetooth banner; `connect_failed` then `scan_failed/radio_off`, retryable; both phones return |
| Radio off during a pairing search | `83d35ae/windows/radio-off-search-failed` | FAIL | No banner, and the phones did not come back |
| The same, after the fix | `273add6/windows/radio-off-search` | PASS | Banner; after radio on, the phones return without a click |
| No adapter | `273add6/windows/no-adapter-attempt` | NOT RUN | Disabling the device answered "Generic failure" and set a restart-required flag; the computer is never restarted |
| Service held by another program | `273add6/windows/service-held` (first try: `service-held-first`) | PASS | A: `access_denied`, fatal; B keeps its codes; after release A connects. This is a service lock, not a privacy denial |

## F3: closing with a request open

Each ending ran with two links and one `connect` that had no answer yet. All counted runs are clean:
the open request settled once, no `send` was repeated, the host process ended and both phones
reported their link ended.

| Ending | Runs | Result | Phones' link ended after | Host exit code |
|---|---|---|---|---|
| Native port disconnect | closeport-1, -2 | PASS | 3.06 to 3.08 s | 0 |
| Host process killed | killhost-1, -2 | PASS | 3.17 to 3.23 s | 4294967295 |
| Connector tab closed | closetab-1, -2 | PASS | 3.14 to 3.15 s | 0 |
| Shut down | shutdown-1, -2 | PASS | 3.06 to 3.13 s | 0 |
| Browser closed | browser-1 to -3, reopen -2 and -3 | PASS | see `clock.json` | 0 |

The host exited with the ending itself, within the clock uncertainty of about 160 ms (PC round trip
310 to 330 ms, phone round trip about 45 ms; times are in
[windows/close/timings.txt](windows/close/timings.txt)). After a new start: new `hello`, new handles,
no old request. Shut down: the host's `shutdown` error comes before `shutdown_complete`, its last
message. The exact-once `port_closed` outcome is simulated, in `integration.test.ts` and
`port.test.ts`. Last-byte and pipe-closure times are not shown; they stay with #125.

## F4: loss and recovery

| Row (`windows/f4/…`) | Result | Seen |
|---|---|---|
| `stop-app` | PASS | Three attempts with waits of 1, 2 and 4 s, then a search; A connects after sharing is on again |
| `kill-host` | PASS | A new port without a click, `hello` and `ready` first, first `connect` about 5 s later, both return |
| `kill-scheduled`, `kill-open` | PASS | The new port gets `hello` first and only connects of its new cycle. Unit test `'drops the wait with its port'` |
| `stale` | PASS | The old address fails three times, the search finds A; the stored address is unchanged while the attempts fail and differs after the authentication (`stored-addresses.txt`, hashes) |
| `unusable` | PASS | `invalid_request` `unsupported_target`, then the search connects |
| `other-fails` | PASS, not as the plan expected | Both phones off, then B on: B did not return by itself while A's search ran; it returned after A was found. This matches the scenario "Second phone fails during a search" (a search lasts at most 300 s) |
| `disconnect`, `shutdown`, `closetab` | PASS | No `connect` for 60 s afterwards |
| Ambiguous address | REUSED | [reconnect-recovery at a5cd33e](../../reconnect-recovery/a5cd33e/) |

## F5: late events

`windows/f5`: every event of port 1 replayed to its old listeners changed no page text and caused no
post; the codes the phones sent then arrived on the new port's connections, none crossed. One old
`message` replayed to the current port closed the port with a protocol failure; the page opened no
port for 60 s; Reconnect gave a new `hello`, new handles and both phones. Not as planned: the phones
sent one code each during the replay wait, not one every 2 s.

## F6: the toolbar button

`windows/f6`, real mouse clicks. PASS in every row: no page; page in the background; five clicks
within 1 s without and with a page; after the worker was stopped; owner in a second window; tab
duplicated; browser quit and restored with one and with two connector tabs. One owner, one host
process, the owner's tab in front; an extra tab says that the connector is open in another tab.
Differences from the plan are in `windows/f6/note.txt`: restore by `--restore-last-session`, not
"Restore pages", and the tab was duplicated by `chrome.tabs.duplicate`.

## Defects found, fixed test-first

1. A row read "Connected without codes" while the user's Disconnect closed its link (seen on
   72aa368). Fixed in 02d10a1.
2. Radio off while a pairing search was open showed nothing and the phones did not return (seen on
   83d35ae). Fixed in 273add6.

3. "Reconnect" stayed disabled after "Shut down" when the host exited before the page closed its port
   (seen on macOS). Fixed in 03ad714.
4. A review of the fixes found, from the code, that "Reconnect" could stay disabled after other failures
   of a shutdown and that a pairing search the user had stopped could start again. Fixed in 34c2a40.

The rows that the last two fixes touch were repeated on 34c2a40: `../34c2a40/windows/` holds radio off
during a search and with two links, Shut down twice (`close/shutdown-3, -4`) and the F4 `shutdown` row.
All PASS. Other rows were not repeated: the fixes change `connector.ts` only in the disconnect row, in the
radio check behind an open pairing panel and in the handling of a failed shutdown.

## Attempts that do not count

Faults of the driver scripts, each with its note: `windows/close/invalid`, `windows/f4/invalid`,
`windows/f5/invalid`, `windows/service-held-first`. Two were not kept: the first log of the failed
radio-off search run was overwritten by its rerun (the second failed log is kept), and runs that
ended while the drivers were being written.

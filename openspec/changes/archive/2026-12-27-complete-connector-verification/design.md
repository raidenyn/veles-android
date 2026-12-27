## Context

`brainstorm.md` holds the decisions, their evidence and the owner's answers; `specs/chrome-connector-page/spec.md` holds the behaviour. This file fixes the contracts between the parts: the
message of the worker to the pages, what the auditor enforces, what the tap may do, and what each device case has to show.

Facts that shape the design:

- `ConnectorOwnershipCoordinator` (service worker) keeps `owner` in memory only. `ConnectorOwnership` (page) answers a probe only for its own document id, which a restarted worker does not know.
- With Web Locks the lock decides who owns; the worker's record serves the focus. Without them the record decides.
- Chrome does not call `onDisconnect` of the side that called `port.disconnect()`. `gateNativePort` and the controller wrap the raw port and use only `postMessage`, `disconnect`,
  `onMessage.addListener` and `onDisconnect.addListener`.
- The connector posts through a gate that asks the worker first, so a post can cross an event that Chrome already delivered.
- Node 26 of the CI and of this container runs TypeScript files whose types can be stripped.

## Goals / Non-Goals

**Goals:** the owner is found again after a worker restart; every message of the unit tests is checked against the frozen contract by code that shares nothing with the production validator;
each item of #127 has a verdict per platform, or an approved exception.

**Non-Goals:** the background and freeze cases (#90), installers and signing (#89), the host's own verification inventory (#125), the overall Gate C verdict (#102), a release identity on macOS, a change of host, protocol or phone.

## Decisions

### D1. Finding the owner again (`ownership.ts`)

New message from the worker to all pages: `{ type: 'veles.connector.owner-query' }`. Answer: `{ type: 'veles.connector.owner-here', documentId, tabId, windowId }`.

- **Page:** answers only while `owned` is true, also after it asked Chrome for its tab (`currentTab`, in production `chrome.tabs.getCurrent()`, injected through `ConnectorOwnershipApi`). It returns `true` from the listener
  while it waits. Any other page returns `false` and stays silent, so its silence cannot win over the owner's answer. The existing probe for a known document id stays as it is, also for a page that does not yet know that it
  was granted: without locks a competing claim would else replace it.
- **Worker:** one method `livingOwner()` replaces the direct reads of the record. It probes the recorded owner; when there is none or it is dead, it sends the query, bounded by the probe's time limit, checks the answer (document id
  pattern, whole numbers from 0), stores it and returns it, or stores and returns `null`. Each living owner gets its present window from `tabs.get`; the recorded window is used only when Chrome gives none.
- **`focus()`** uses `livingOwner()`. **`claim()`** uses it only when the page holds no lock and the recorded owner is not in the same tab. A claim with the lock is granted at once, as today.
- All of this runs inside the existing queue, so two requests cannot see different owners.
- **What the second page says:** `ownerTab` of a refused claim is set only when the focus answer has `focused: true`. A page that the worker refused, which happens only without locks, now asks for the focus too; today it says
  "was focused" without having asked.

Alternatives (`storage.session`, the launcher's ping) are rejected in `brainstorm.md`.

### D2. The outgoing auditor (`test/connector/contract-oracle.ts`)

`OutgoingAudit` lives in the file of the oracle and imports nothing, so the device tool can load the same file. It is told of three things: `posted(message)`, `received(event)` and `ended()`. It keeps its own state from these alone.

| Rule | Violation when |
| --- | --- |
| end | anything is posted after `shutdown`, or after the port ended |
| negotiation | anything but one `hello` is posted before a valid `ready`; a second `hello`; anything after a refused or unusable `ready` |
| version | a post-ready message has no `api_version`, or another one than `ready` chose |
| shape | `assertOutgoingEnvelope` refuses the message for the present phase |
| request id | the id belongs to a request without a terminal event |
| handle | `stop_scan`, `connect` by device, `disconnect` or `send` uses a handle that the host did not issue on this port, or a scan or connection handle that ended |

- The rules run in this order, and a message gets at most one violation. The phase and version rules come before `shape`, because the oracle would else report them as a wrong shape.
- `received` understands only valid events by the contract's event table. Any other event changes nothing.
- Violations are collected with a `kind` and the message type, never with a record, hint or handle. `test/setup.ts` checks after every test that no port has one. Throwing inside `postMessage` would look like a failed post.
- `MockNativePort` creates an audit by default and feeds it: a post when it is made, an event when it is delivered and before the listeners run. A test that starts in the middle of a session names the handles it assumes (`port.audit.issue(...)`). A test that posts no
  envelopes at all passes `{ unaudited: '<reason>' }`.
- Tests of the auditor itself give it one wrong message per rule. The production validator is not imported anywhere in this file.
- The simulated port of the packaged-browser check is not audited: it runs inside the page, and the tap audits real pages.

### D3. The port tap (`test/device-matrix/`)

TypeScript that Node runs directly; `tsconfig.json` gets `allowImportingTsExtensions`. The folder is outside `src`, so no package contains it. Files:

- `tap.ts`: one self-contained function, installed with Playwright's `addInitScript` before the page's own code. It replaces `chrome.runtime.connectNative` by a function that opens the real port and returns a facade with the four members above. It reports every post, event, end and
  control to the driver at once.
- `judge.ts`: pure functions on the log. `judge(entries)` returns the audit violations, requests without a terminal event on a port that lives on, requests that
  were open when their port ended, requests with two terminal events, repeated `send` records, Bluetooth work before `ready`, and the wait before each connect. `redact(entries)`
  returns what may be stored: handles as `scan-1`, `device-1`, `connection-1`, hints as `address-1`, records and advertisements as size and SHA-256, no label.
- `run.ts`: the driver. It attaches to Chrome over a loopback tunnel, installs the tap, clicks the page's buttons, calls the development hook, changes a stored address, logs changed page text, and writes the redacted log, the judgement and its input hash. Raw messages stay in its memory.

**Every end of a port is an `end` entry** with who made it: `chrome` (`onDisconnect`), `page` (the page called `disconnect()`), `tap` (`closePort()`) or `driver` (tab or browser closed and the page's own report did not arrive). Without it an open request would look like a lost one.

**The wait before a connect** runs from the loss of the link, or from the terminal event of the attempt before, to the next connect, because the policy starts its delay when an attempt has ended and an attempt can last 20 s. Repeats after `busy` belong to one attempt.

Controls of the tap, each written to the log as `control`:

- `closePort()`: calls the real `disconnect()` and then the facade's `onDisconnect` listeners, because Chrome does not notify the caller. The log names the second part as made by the tap.
- `hold()` / `release()`: keeps inbound events back and gives them on in order.
- `replay(oldPort, entries, target)`: gives recorded real events of an old port to the listeners of the old port, or to those of the present port.

A post that uses a handle whose end was delivered less than 250 ms before is reported as `crossed`, not as a violation, and only when the host answered it with a correlated error or the port ended. It does not make a run unclean; the ledger row names each one and the adjudicator sees it.

### D4. The runs

One frozen commit that passed the whole-branch review. Per platform: the production host built from it, the development channel of the extension, Chrome for Testing with a new profile, two paired phones. On macOS the host is the canonical `VelesOtpDebug.app`.
A later change in `web-extension/src` makes the rows outdated whose code it touches; they are repeated, and the ledger keeps the first result.

| Family | Case | Shows |
| --- | --- | --- |
| F1 macOS permission | Switch off, search; switch on, Retry | Exact text and screenshot; then scan, find and connect with the same profile, extension id and phones; the text stays until the success and then goes |
| F2 errors | No host; host that offers no common version; radio off during a search and with two links; no adapter; service held by another program | Page text; code, stage and recoverability; other phone goes on where the radio allows it; no Bluetooth request before `ready`; recovery by the page or by a new request |
| F3 closing | `closePort()`, tab closed, browser closed, "Shut down", host killed; each twice | Below |
| F4 loss | Phone app stopped; host killed; stale address; unusable address; other phone fails meanwhile; Disconnect, bridge shutdown and closed tab | At most three attempts, with waits of 1, 2 and 4 s (5 s before the first one after a new host), then a search; `hello` before any Bluetooth request on a new host, and nothing of the old recovery on it; no attempt after a deliberate end; no repeated `send` |
| F5 late events | Events of the old port given to the old listeners while both phones carry codes; an event for an old connection given to the present port | Old listeners: nothing changes. Present port: it closes as a protocol failure, as the contract asks; nothing reconnects by itself; Reconnect gives a new port; no record reaches another phone |
| F6 toolbar | Real click by the operating system's input, five fast clicks, after a worker stop, with duplicated and with restored tabs, owner in another window | One owner, one host process, the right window and tab in front |

- **F3 state at the moment of closing:** two links with traffic, a running scan, and a connect that the host holds: phone A restarts sharing and is connected again at its new
  address; only then a third, made-up peer connects to A's old device handle with `velesDebug`. The host allows one connect for each address, so this order keeps both links. An attempt without two links is not valid and is repeated.
- **F3 outcome of open requests:** the connector ends them inside the page, not on the port. The device run shows which requests were open, that the host gave no terminal event, that the promise of the made-up connect settled once, and that nothing was sent again.
  That each open request ends once with `port_closed` is shown by unit tests, which the ledger names and labels as simulated. It never counts as an answer of the host. After a port loss or a killed host the page starts a new host by itself. "Shut down" must show the host's own errors and `shutdown_complete` as its last message.
- **F3 cleanup:** the host's exit is observed on the process itself: on Windows by waiting on its handle, with the exit code; on macOS by `kqueue` `NOTE_EXIT`, without one. The phones' traces give the time each link ended. The clock offset of each phone is measured
  before and after, and the ledger states the bound. The strict proof of the last output byte stays with #125.
- **F2 service held:** Windows only, by the exclusive holder of the OTP-23 evidence. It is labelled "service access denied", not "permission denied".
- **F2 no adapter:** Windows only. When Windows asks for a reboot, the adapter is enabled at once, the row is `NOT RUN`, and the owner is asked for a disposition before the ledger closes.
- **Known non-Mac phone clears the Mac text:** not possible on one computer. The unit test is named and labelled as simulated.
- **F4 ambiguous address:** the automatic tries of #241 are the present behaviour; their evidence is linked.

### D5. The ledger

`docs/evidence/otp07-follow-up/ledger.md`: one line per checkbox of #127 and platform with the columns item, platform, implementation, unit test, evidence, result, what is not shown. Results: `PASS`, `FAIL`, `NOT RUN`, `REUSED` (link and commit), `EXCEPTION` (date and words of the owner), and `SIMULATED` (name of the unit test and the reason), only for the parts that D4 says a device run cannot show.
Runs are in `docs/evidence/otp07-follow-up/<commit>/` with `manifest.json`, `SHA256SUMS`, one file per platform and the redacted logs. Failed attempts stay. The adjudicator is a new agent on the review model that gets the folder, the ledger, the issue text and the judge's source, repeats the judgement from the logs, and writes `adjudication.md`.
A `PASS` that the adjudicator does not confirm is changed or run again.

## Risks / Trade-offs

- [The query adds up to 500 ms to the focus when no page answers] → only for a second tab without a living record; the page waits up to 2 s.
- [Without Web Locks the owner may have been granted but not know it when the worker restarts] → it stays silent, and a second page could win. Every supported Chrome has Web Locks, which then decide.
- [The tap changes the timing or behaviour of the port] → the facade adds no wait; per platform one session without the tap is compared with one with it, by page text and phone trace.
- [Logs stored after redaction cannot show a raw value] → the driver judges the raw log and stores its hash; the adjudicator repeats what the redacted log allows and says what it could not repeat.
- [The Mac's switch or a real click cannot be scripted] → ask the owner in the thread; the case is not replaced by a simulation.
- [A phone's clock drifts] → offset measured before and after each case; the larger one is the bound.
- [The auditor finds violations in existing tests] → a wrong test double is corrected; a wrong message is a defect and is fixed with a test.

Rollback: revert the commit. Nothing stored changes its form.

## Design Summary

OTP-19 (issue #101, RFC section `### OTP-19` in `docs/rfcs/2026-08-21-otp-external-devices.md`) completes the use of one
phone with several computers and of one computer with several phones. Links, sessions, keys, queues and revocation are
already separate for each peer. What is missing:

- **Capacity is silent.** The phone refuses the ninth device without a word, and the connector page blames the bridge.
- **One slow phone stops the page.** An unanswered connect, disconnect or send becomes a failure of the whole page, and
  a failed disconnect can disable the buttons of every other phone.
- **No proof on protected links.** The physical evidence of OTP-06 and OTP-23 used synthetic plaintext, so the
  acceptance of the issue needs new tests, evidence tools, a repeated matrix on real devices and a document of the limits.

## Outcome

Outcome: ready
Authority: the accepted RFC task `### OTP-19`, which `openspec/decision-policy.md` trusts as owner approval for the
scope it settles, and the open acceptance list in the body of issue #101.
Assumptions:
- The phone admits at most eight links and refuses the next one during setup — OTP2-GAT-004 in
  `protocol/docs/veles-v1.md`; `GattTransport.connect` and `SharingGattServer.admitLink`.
- No wire signal says "phone full"; the host reports the refused link as a failed connect (`gatt_connect`,
  `gatt_profile`, `subscribe`, `setup_timeout`, on Windows also `unreachable`, `mtu_too_small`) — the link workers in
  `native-bridge/host/src/`.
- A `timeout` of any request reaches the page as a page-wide failure, because `failPending` in
  `web-extension/src/connector/port.ts` answers the caller and also emits a failure; a failed disconnect does so in
  `ConnectorApp.runDisconnect`, and a fatal one makes `canRunBleAction()` false for all phones — code read 2026-12-25.
- Every caller of connect, disconnect and send already gets the result, so the second report is not needed for them —
  `PhoneConnects`, `SessionManager.terminate`, the pairing flow.
- When a send gets no answer for 30 seconds, the host itself drops that one link and reports it as ended, and the page then
  reconnects it like any lost link — `on_tick` and `drop_conn` in `native-bridge/host/src/core.rs`, `recoverLost` in
  `connector.ts`; the planning reviewer ran both host sequences on the real `ConnectorApp`, 2026-12-25.
- The existing debug telemetry of the phone also sees protected records: per peer it keeps size, SHA-256 and time of
  each whole record in both directions, API return codes and callbacks — `TransportTelemetry`,
  `SharingGattServer.delegateRecord` and `send`. Protected records are unique, because each session has fresh keys and each record its own number.
- The host separates the links of several phones, with tests — `native-bridge/host/tests/live_runtime.rs`, `queues.rs`.
- Two phones (NE2215, OnePlus 6T), Windows and the Mac are reachable — `homepc status`, `homepc --host mac status` and
  `homepc devices`, 2026-12-25.
Constraints:
- No change of contract logic — `openspec/decision-policy.md`. No new dependency — same file.
- An overflow of the host's output queue ends the host and so all its links — OTP2-BRD-030a; it stays.
- No error holds a code, key material, an installation id or a native handle — `openspec/specs/chrome-connector-page/spec.md`.
- "A failed connect to one phone MUST NOT disable the search, other phones or the pairing" — same file; today's timeout breaks it.
- Debug tools are absent from release builds — `:app:releaseHookGuard`, `web-extension/test/bundle.test.ts`.
- Injected clocks, no sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- New functions score at most 15, listed ones do not get worse — `.agents/rules/repo-cognitive-complexity.md`.
- Signing keys are reused, never made again; no uninstall or data clear — `.agents/rules/repo-signing-keys.md`, `android/AGENTS.md`.
- The macOS test host is the signed test app — `.agents/rules/native-bridge-test-app-tcc.md`.
- Real phone and real Chrome before done — `.agents/hooked-rules/repo-real-device-testing.md`.
- A new capability needs a wrapper page and a navigation entry — `docs/AGENTS.md`.

## Approach and alternatives

Chosen: keep the architecture, give each failure to the phone it belongs to, show capacity on both sides, and prove the
isolation with record hashes from both ends.

- **A new "phone full" answer on the wire** — rejected: it changes contract logic, and a full phone cannot give an
  unauthenticated device a trustworthy answer. The phone shows the refusal; the page names the limit as a possible cause.
- **Drop the oldest link when a ninth device connects** — rejected: the contract refuses the ninth, and it would let one
  device push out another.
- **Only better texts, page-wide failures stay** — rejected: the buttons of healthy phones would still be disabled.
- **Physical proof by the readouts of the page alone** — rejected: they do not show that the bytes went to one peer only.
- **Eight real computers for the ninth-client run** — not available. A debug setting occupies slots instead.

## Key Decisions

- The phone's refusal is a state, not a message with a timer: it starts with a refused device and ends when an admitted
  link ends or sharing stops. It names no device, because the refused one is not authenticated.
- `cap_exceeded` on a connect gets its own scope `capacity`: it shows on that phone's row, drops no address, starts no
  search and does not count for the Windows hint.
- The port does not report a `timeout` of `connect`, `disconnect` or `send` for the page. `hello`, a scan, a refused
  post, an invalid message and a closed port stay page-wide: they are about the bridge.
- A connect that timed out has the scope `phone`; its saved address stays.
- A new scope `link` holds a failed disconnect. It does not count for the Windows hint. It ends when the link is gone, for
  any reason. A disconnect of a handle that the host no longer knows is done, not failed.
- A successful disconnect no longer clears a page-wide failure that has another cause.
- A send without an answer needs no new code after the port change: the host ends the link and the page reconnects. An own
  disconnect of the page was planned first and rejected, because it would stop that reconnect.
- The evidence holds sizes, SHA-256 values and times, never record bytes: equal hashes of whole records at both ends
  prove that they are byte-exact.
- Two Chrome profiles on one computer are best effort: the document says so, and no code tries to arbitrate.

## Work decisions

Design: detailed — which failure belongs to one phone and how a refusal is shown could be decided incompatibly from the RFC text alone.
Planning: detailed — the opt-in for tasks-only planning is absent, and the device runs depend on the order of the tools, the review and the build.
Execution: direct — the tasks share the connector page and one debug telemetry object, so a split has no disjoint write scopes with a real gain.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — a wrong choice changes a few functions and texts; no later artifact fixes data or a contract.
- Reversible: holds — no requirement is removed or renamed, nothing stored changes, and there is no migration.
- No staged review required: holds — no Ask or Stop row of the policy applies, and no project rule asks for one.
- Re-check: holds — the specs remove and rename nothing, and the tasks add no dependency, migration or contract change.
- Batched review: 3 rounds, clean
- Re-check: holds (apply)

## Decided without you

- Review mode: batch, by the criteria. Re-check: holds — the specs remove and rename nothing, and the tasks add no dependency, migration or contract change.
- Batched review: 3 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The ninth-client run uses debug-occupied slots beside real links, because eight real computers are not available. The
  refusal itself happens on a real link. How many real links the phone's Bluetooth chip can hold stays unproven, and the document says so.
- Any Bluetooth LE device that connects to the phone while eight are connected can cause the notice, also one that is not a Veles device.
- A phone that is full can look unreachable, so after three failed attempts the page may drop the saved address and search. Trust stays.
- The page can hold 256 waiting sends for all phones. More than eight stuck phones can fill it for up to 30 seconds; it stays.
- An answer of the bridge that arrives after its request timed out, other than an error, still closes the port and so
  affects all phones. The contract asks for this, and the host has the same 30-second limit, so it needs an exact race.
- An overflow of the host's output queue ends all links of that computer, as the contract says.
- Windows `access_denied` of a connect was treated as the computer's Bluetooth and disabled every phone's controls; the
  physical runs showed it, and it is fixed in the extension as a failure of that phone only. macOS is unchanged.
- The physical runs did not meet some expected results as planned: no automatic reconnect after Bluetooth returns on
  Windows or after sharing restarts (filed as #241), and background copy on macOS stays unproven.

## Open Questions

None.

## Questions to the owner

### 2026-12-25: When and how to run the physical matrix

The code, the tests and the whole-branch review are done (tasks 1.1 to 4.2). Tasks 5.1 to 5.4 are 44 runs on both
phones, the PC and the Mac, and case `a4` turns a computer's Bluetooth off, which also cuts its Bluetooth keyboard and
mouse. Run everything now, run without that toggle, run later, or leave the matrix to the owner?

Answer (2026-12-25): now, including the toggle.

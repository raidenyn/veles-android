## Design Summary

On macOS the host must see that a radio power-off ended a link. CoreBluetooth reports a disconnect for at most one
peripheral at a power-off; for every other link and pending connect it only calls `centralManagerDidUpdateState` with a
state below `poweredOn`. That callback becomes a second authoritative native completion.

The vendored `bluest` gets two small hooks: one that reports each state callback, and one that runs in the same block of
the CoreBluetooth queue that issues a connect. A small portable ledger in `macos_link.rs` counts the callbacks below
`poweredOn` and notes the count at which a connect was issued. `release` then also accepts "a callback below `poweredOn`
came after this link's connect was issued". Everything else stays fail-closed.

## Outcome

Outcome: ready
Authority: the owner's decision of 2026-12-27, see Key Decisions and Questions to the owner. The issue reserves this contract change for a brainstorm.
Assumptions:
- The fence stays because the release is tried while the central is off — `disconnect_device` of the vendored `bluest` returns `AdapterUnavailable` at once when the state is not `PoweredOn`, `release` then returns `false`, `FinishGuard` announces nothing, and no later step retries. In `docs/evidence/otp07-follow-up/34c2a40/macos/radio-off-links` the link that ended by the 1 s poll (31.93 s) stayed fenced and the one that ended by an event (31.55 s) did not; in `radio-off-search` both connects that were pending at the power-off (`c7`, `c8`) stayed fenced.
- At a power-off macOS sends `didDisconnectPeripheral` for at most one link, then the state callback — measured, see Measurements.
- A pending connect gets no completion at a power-off, and neither it nor an old link comes back when the radio is on again — measured, see Measurements.
- Asking again after the radio is back cannot replace the callback — measured: `cancelPeripheralConnection` for a link or connect that the power-off ended got no answer in any of 5 cycles.
- The callback means that links are gone — the CoreBluetooth SDK header, `centralManagerDidUpdateState:` "A state below CBCentralManagerStatePoweredOn implies that scanning has stopped and any connected peripherals have been disconnected." It does not mention pending connects.
- States other than `poweredOff` below `poweredOn` (unknown, resetting, unsupported, unauthorized) — NOT measured. The owner accepted the header's text for them.
Constraints:
- A release counts only through an authoritative native completion, never through a state poll (`native-bridge/host/src/macos_link.rs`, issue #257).
- Vendored `bluest`: every changed file needs its row in `VELES-PATCH.md`, the diff and the manifest; `verify/check-vendored-patches.mjs` proves them (`docs/reproducible-builds.md`).
- macOS runs use the one test identity and reuse its Bluetooth grant (`.agents/rules/native-bridge-test-app-tcc.md`).
- Tests use no wall clock (`.agents/rules/repo-no-time-based-tests.md`); new functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`).
- Behaviour changes need a real device run (`.agents/hooked-rules/repo-real-device-testing.md`).

### Measurements

A throwaway Swift probe on macOS 26.5.2 (25F84), 2026-12-27, in the approved test bundle (the designated requirement was
equal to the baseline, the earlier grant was reused), with the two test phones and `IOBluetoothPreferenceSetControllerPowerState`.
The probe and its folder were removed. The logs were lost when the folder was synced again, except for the last one; these
are the lines read during the session.

| Case | Cycles | Observed |
|---|---|---|
| Two links up, power off | 2 | `didDisconnect` for one phone (P1, then P2) after 33 to 36 ms, with the central still `poweredOn`; 40 to 43 ms later the callback `poweredOff`, with both peripherals `disconnected`; never a `didDisconnect` for the other phone |
| Connect pending to an absent device, power off | 2 | only the callback `poweredOff` after 56 and 80 ms, the peripheral then `disconnected`; after power on it stayed so |
| Connect to two present phones, power off about 60 ms later | 2 | one `didConnect`, then the callback `poweredOff`; no `didDisconnect` for either; in the 8 s after power on no `didConnect` came by itself; a new connect worked for both |
| `cancelPeripheralConnection` after power on, for links or connects that the power-off had ended | 5 | no callback in 4 to 5 s |
| `cancelPeripheralConnection` with the radio on, for a link and for a pending connect | 5 | `didDisconnect` within 5 ms |

A third cycle with two links ran too, but only its end was read, so it counts only in the row about the cancel.

## Approach and alternatives

Chosen: the state callback as a completion, bound to the connect by order on the CoreBluetooth serial queue.

- **Wait for the radio and disconnect again.** It would need no change of the contract, but macOS answers nothing. Rejected by measurement.
- **Restart the host when the radio is back.** No change of the contract; the extension would do what "Reconnect" does, for every phone. The owner did not choose it.
- **Read the state when releasing.** A state poll; the issue rules it out.
- **Compare the ledger before the connect, outside the queue block.** A power-off and power-on between the read and the connect would release a live link. Rejected; the mark is set in the block that issues the connect.

## Key Decisions

- 2026-12-27, owner: which state callback counts as a release. Answer, in the owner's words: "Any state below powered-on" (the option's text: "Follows Apple's header text literally, so a Bluetooth stack reset or a revoked permission also releases. Covers more recoveries, but I did not measure those states and the header does not mention pending connects.").
- The state counts only as the callback delivers it: it is read inside `centralManagerDidUpdateState`, on the queue, and nowhere else for this purpose.
- A callback counts for a link only when it came after the link's connect was issued. A connect that was never issued holds nothing.
- The core's fence and the wire contract do not change.

## Work decisions

Design: detailed — the order between the connect, the callback and the release decides whether a live link can be released, and the text of the issue leaves it open.
Planning: detailed — the opt-in for tasks-only planning is absent from the decision policy.
Execution: direct — the tasks build on each other's interfaces and the device runs need the finished host.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the one choice that could invalidate later work, what counts as a release, was measured and decided by the owner before the design.
- Reversible: holds — one new capability is added, nothing stored or sent changes its form, and the change is one host release.
- No staged review required: holds — the contract change that the policy stops for has the owner's answer; no new dependency; no owner instruction for staged review.
- Re-check: holds
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5, as the conductor's instruction and the default say.
- Re-check: holds
- Batched review: 2 rounds, clean
- The issue has no Start section and no task file, so there was no reconcile step. Its acceptance list is used as the task.
- A connect that was never issued to macOS, for example because the radio was already off, now counts as holding nothing. Before, it fenced the phone as well.
- Review round 1: 0 critical, 2 high, 5 low, all accepted and fixed. High: a second provenance check with its own list of patched files; a planned test that used the wall clock. Low: a connect that could go to a central just powered off, wakers kept after a release, the fake's constructor, a duplicate test, a stale comment.
- Review round 2: 0 critical, 0 high, 3 low, all fixed after the round: the wrong function named for the Python list, a test that exists already, two texts that say the adapter never ran on a Mac.
- Out of scope, for a follow-up issue: a phone that drops the link during discovery may stay fenced in the same way, because its disconnect event is not kept in that phase. This is read from the code and not tried on a device.
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply: a flaky process test (`broken_stdout_terminates_clean_bounded`, flaky on the base branch too) is fixed in the test.
- Apply: the Mac run cases take no picture, because the tool refuses one while a phone is stored under the name "Phone".
- Apply: the first radio-switch program ran outside the signed test bundle and caused one Bluetooth prompt for `bt`; the runs use the bundled one.
- Apply: #259 filed for a link that the phone drops during discovery (read from the code, not tried).
- Apply, whole-branch review: 0 critical, 0 high, 3 low. The three low text findings are deferred: the host README sentence on the release rule omits `didFailToConnect` and the disconnect event; two comments in `tests/process.rs` describe the old broken-stdout test; the evidence README does not say that most raw logs of the earlier probe were lost.
- Head review: 0 critical, 0 high, 4 low, all fixed: the three deferred points above, and the host README and the `macos_map.rs` header naming a release-settle rule that file does not hold (older than this change).

## Questions to the owner

### 2026-12-27: What counts as a release at a radio power-off

Question: on Bluetooth power-off macOS reports a disconnect for at most one phone; the others only get the central's "powered off" callback, so the host keeps them
fenced forever. May that callback count as an authoritative release? Options: the powered-off callback only (recommended), any state below powered-on, or keep the
rule and restart the host.

Answer: "Any state below powered-on"

The message that explained the question said that the two-link case had 3 cycles. Its power-off was observed in 2; this was corrected in the thread.

## Open Questions

None.

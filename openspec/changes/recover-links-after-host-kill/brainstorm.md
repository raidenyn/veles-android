## Design Summary

When the native host is killed on Windows while a connect is in flight, Windows keeps the Bluetooth links of the dead process up for more than 8 seconds. The page's first two automatic connects per phone are refused by Windows, and the third one gets the old link that is still open. The phone answers the new hello in its old session with a rejection and closes the link. Only now is the old link gone, but the page has used its three attempts. It says "could not be verified. Remove it here and pair it again…", and only the one try per device of the following search is left.

The change: in an automatic reconnect, the first rejection by a phone (`preauth_reject`) on a host port counts as the end of an old link, not as distrust. The page adds no failure to the row, waits the usual 5 seconds and gives this phone its three attempts anew. A second rejection on the same port, and every other failure, counts as today.

## Outcome

Outcome: ready
Authority: issue #268, which the conductor's start instruction names as the task. It fixes the scope and the acceptance. The approach follows the existing pattern of `ReconnectPolicy` and `RELEASE_DELAY_MS` (one viable approach, established and permitted), so the owner boundary asks for no approval.

Assumptions:
- Both phones refuse because the new hello arrives in the old, still open session. Proven on 2026-12-29 by the phones' own trace of a run of unmodified `bc611a29`; see "The phones' trace" below.
- The refusal ends the old link, and a connect after it gets a fresh session. Proven by the same trace: `disconnected` follows the rejection at once, and the next hello comes after `connected`, `mtu` and `subscribed` and is accepted.
- The present page recovers only by luck. Proven by two rehearsals of `close-host-killed` with unmodified `bc611a29`: one passed through the tries of the search (18.2 s and 21.4 s after the kill); one failed at step 19, because the only try for the second phone ended `unreachable` and nothing followed.
- Three new attempts after the refusal are enough. Shown on 2026-12-29 by a prototype on the devices: three rehearsals of `close-host-killed` in a row passed, each with both rejections, and both phones were connected 20.4 to 21.1 s after the kill, at the first new attempt. The prototype renewed after every failed authentication, not only after a rejection, and was removed afterwards. A rehearsal is no evidence for the product; the full run follows with the implementation.
- The rejection can be told from other failed authentications. The record of 3 bytes in all runs has the hash of `0f 00 00`, the constant `preauth_reject` frame of the protocol. A prototype that renewed after every failed authentication broke the replay of `ambiguous-address`: there the link proves the other phone, and trying the same address again only loses time. So only the phone's own rejection is renewed; with that limit the prototype passed all connector and session tests, the replay included.
- The phone closes its side of a rejected session, and a repeated subscription in an open session changes nothing. Read in `PhoneSessionEngine.onInbound` and `SharingGattServer`.

Not known: why Windows holds the links longer when a connect is in flight. In the recorded run `docs/evidence/otp07-follow-up/273add6/windows/close/killhost-1` the first connect after 5 s simply worked. The fix does not depend on the reason or on the time.

Constraints:
- Unit tests never sleep and never read the wall clock; the clock is injected (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15, and listed ones get no worse (`.agents/rules/repo-cognitive-complexity.md`). `handleClose` and `authenticateConnection` of `connector.ts` are at 15.
- No instruction, skill or configuration file names an issue number (`.agents/rules/repo-project-board.md`).
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`. This change adds none.
- No new dependency; no change of a contract's logic (`openspec/decision-policy.md`).
- `close-host-killed.json` is not changed: no longer wait, no removed check (issue #268).
- Device runs follow `docs/device-runs.md`. The devices are shared, so the slot is agreed with the other task threads first. Committed records hold no serial, address, host name or account name.

## The phones' trace

Rehearsal of `close-host-killed` with unmodified `bc611a29`, Windows, 2026-12-29. Page times are seconds after the kill.

| Time | Page and host | Both phones |
| --- | --- | --- |
| before | both sessions open; a connect to one phone is in flight | `connected`, `mtu`, `subscribed`, hello of 106 bytes, answer of 106 bytes |
| 0 | the host is killed | nothing: no `disconnected` |
| 6.1 and 8.3 | first and second connect to each phone: `access_denied` | nothing |
| 12.4 to 13.2 | third connect to each phone: connected | hello of 106 bytes **without** `disconnected`, `connected`, `mtu` or `subscribed` before it; answer of 3 bytes (`preauth_reject`); `disconnected` 16 to 28 ms later |
| 18.2 and 21.4 | the search tries each device once | `connected`, `mtu`, `subscribed`, hello of 106 bytes, answer of 106 bytes: accepted |

So the connect in flight went to one phone, but Windows kept the links of both.

## Approach and alternatives

**Chosen: renew the phone's cycle once per port after its first refusal.** The refusal itself is the proof that an old link was in the way and that it is gone now. It needs no memory of earlier links, so it also covers a reopened page and a restarted browser.

- **The phone accepts a new hello in an open session**, or begins a new session on a repeated subscription. Rejected: it changes the protocol's rule for a hello in an open session, needs an update of the phone app, and it is not verified that Windows sends the subscription again.
- **The host ends the old links.** Rejected: a killed process cannot clean up, and a new host cannot tell a link of the dead process from another one.
- **One more connect inside the same attempt.** Rejected: the failed run shows that the connect after the refusal can end `unreachable`, so one is not enough.
- **A longer wait before the first connect.** Rejected: the time is not known, every page start would pay it, and the acceptance forbids it for the case.

## Key Decisions

- Only the phone's own rejection counts. A link that proves another phone, a lost link and a timeout are failed attempts as before.
- Only an automatic attempt that a running cycle owns is renewed. A Connect by the user, also one that joins an automatic attempt, and a try of a search show their failure as before.
- Once per phone and host port. A new port allows it again.
- The first new attempt comes after `RELEASE_DELAY_MS`, the later ones after 2 and 4 seconds as usual.
- The row keeps "Reconnecting…". The rejection adds no failure, so neither the advice to remove and pair again nor the count for the Windows hint changes.
- The record of the cycle's failed attempts starts anew, so an address is still doubted only after three attempts in a row about the address.
- A phone that really no longer trusts the computer gets one more connect, and its advice comes at least 5 seconds later.
- The page text for a refusal stays: after a second refusal it is the right advice.

## Work decisions

Design: inline — the decisions above and the interface in `design.md` leave no incompatible choice.
Planning: detailed — the policy has no tasks-only row.
Execution: direct — two small tasks share `connector.ts`, and the device runs need the finished code.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the cause was proven by the phones' trace and the fix by a prototype on the devices before the design.
- Reversible: holds — page logic, tests and documentation only; no requirement is removed or renamed and no data changes.
- No staged review required: holds — no planned step is an Ask or a Stop of the policy.

Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- The issue has no Start section, no task file and no comment, so there was no reconcile step; its text is the task.
- Review mode: batch, by the criteria.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The specification `protected-record-session` says that every failed authentication consumes an attempt; it gets the same exception as `chrome-connector-page`. `reconnect-authentication` says that a rejection shows the generic failure state; it now says when. The policy's row about a changed contract does not apply: the messages, the phone's answer and the client's answer to it stay, and only the page's display and its next connect change.
- Apply review: 2 rounds, no critical or high finding. Deferred low findings: the protocol document (OTP2-REV-001) does not say that a client may defer the re-pair state once; comments on `recoverPhone` and in `reconnect.ts` state the three-attempt rule without the exception; one sentence of `docs/otp-07-connector.md` reads badly; no kept file shows that the device test setup was removed.
- Behaviour accepted as it was: the note of a refused connect stays on the row until the phone connects; a search tries each found device once.
- One of six rehearsals of `close-host-killed` failed before the kill, because Windows did not reach a found phone at once; recorded in the device run record.
- The device cases together take more than 5 minutes.
- Commits are authored as the earlier task commits of this worktree, which has no configured identity.

## Questions to the owner

### 2026-12-29: Device runs

No question was asked. The issue has no comment headed `Owner input`. The answers used, by the checklist of `docs/device-runs.md`:

- Phone lock screen, changes on the phones and computers, reboots: the standing answers (swipe lock only; "All, but no reboot"; everything is put back).
- Mac and permission prompts: not needed. The change is in the extension, and the failure exists on Windows only.
- A case that cannot run: asked about when it happens, as the policy says for a conductor run.
- Devices and time: the policy says for a conductor run to try the home devices. The other task threads are told first; the diagnosis used both phones and the PC, and the test setup was removed afterwards.

## Open Questions

None.

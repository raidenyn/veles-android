## Design Summary

Issue #241 lists four gaps, all seen on real devices in the multi-peer runs (#120) and in the BLE link run (#208). All four are in the connector page.

1. **Connect right after Disconnect is refused.** Windows keeps a link that this side closed for about 3 s. A connect inside
   that time reuses it, and the phone rejects the new hello. The page already waits 5 s in other places (`RELEASE_DELAY_MS`), but not here.
   The page will remember when it closed a link and let the next connect to that address wait for the rest of the 5 s.
2. **Bluetooth off and on needs a click.** The three attempts are used up while the radio is off, and nothing looks again.
   While the page shows a radio failure it will check with a short scan and, once the radio is back, connect the remembered phones again.
3. **A new address needs a choice from a confusing list.** The page will try the found phones itself, one at a time, until the known phone
   authenticates. The list stays as the fallback and shows only what the current search found, without repeats.
4. **A finished pairing panel hides the search list.** The user's Connect will close a finished panel. A search that starts by
   itself will not start behind it: the row says what to do, and closing the panel starts the search.

## Outcome

Outcome: ready
Authority: the start instruction of the conductor run says that the task of issue #241 is the design approval; the owner decided the open
product choice of item 3, see "Key Decisions".
Assumptions:
- Windows releases a link that this side closed after about 3.2 s — measured, comment of `RELEASE_DELAY_MS` in `web-extension/src/connector/reconnect.ts`.
- A refused connect after a fast Disconnect did not recover in 45 s — `docs/evidence/otp19-multi-peer/d777bc8/adjudication.md`, `88e8cca/adjudication.md`.
- With the radio off the Windows host fails a connect like a lost phone and only a scan says `radio_off` — comment of `doubtedAddresses` in
  `web-extension/src/connector.ts`; `scan_precheck` in `native-bridge/host/src/winrt_map.rs`. A scan request after the radio is back succeeds — the same function's comment.
- A scan that ends by itself is reported as `scan_state: stopped`, after its error when there is one — `on_scan_ended` in `native-bridge/host/src/core.rs`.
- The phone advertises a new address after sharing or the app restarts, and the advert has no name — `docs/evidence/ble-link-release/f9c01af/desktop.md`;
  the host's fallback label `BLE device ..1a2b`.
- The list repeats phones because each scan gives a device a new handle and the extension keeps the devices of earlier scans — `state.ts` (`devices` is only
  cleared with the port), `core.rs` (the dedupe is per scan).
- A failed connect to a wrong device does not disturb another phone's link — `d777bc8` run b5: two wrong devices failed after 25 s each while the other phone kept its link
  and codes. Repeated in this change's device run.
- The installation id that a wrong phone sees is accepted as plaintext — `protocol/docs/veles-v1.md`, OTP2-SEC-003.
Constraints:
- A fault of one phone must not affect another one — `openspec/specs/multi-peer-isolation/spec.md`.
- A phone is accepted only after authentication; a saved address changes only then — `openspec/specs/reconnect-authentication/spec.md`.
- The first pairing keeps the explicit choice of the user — `docs/rfcs/2026-08-21-otp-external-devices.md`, and the owner's decision.
- Unit tests use an injected clock — `.agents/rules/repo-no-time-based-tests.md`. New functions score at most 15 — `.agents/rules/repo-cognitive-complexity.md`.
- A real Chrome run before done, and the issue asks for a real Windows computer and phone — `.agents/hooked-rules/repo-real-device-testing.md`.
- Test apps on macOS keep one signing identity — `.agents/rules/native-bridge-test-app-tcc.md`. No new key, no uninstall, no data clear — `.agents/rules/repo-signing-keys.md`.
- No new dependency — `openspec/decision-policy.md`.

## Approach and alternatives

Chosen: change the extension only. The installed Native Bridge, the protocol and the Android app stay as they are.

- **An identity token in the phone's advert**, so that the page knows its phone before it connects — rejected: it changes the protocol contract and lets others follow a phone.
- **A host event for the radio state** — rejected: it needs a new host and a wire change. A scan request already gives the answer with every installed host.
- **Retry after the refused connect** — rejected for item 1: the phone sees a rejected hello each time. Waiting avoids the refusal.
- **The user picks from a cleaner list only** — the owner chose otherwise.

## Key Decisions

- **Owner decision, 2026-12-26, item 3:** "Try automatically (Recommended)". After the saved address fails, the page tries each found device once per search, one at a time and
  newest first, until the known phone authenticates. The list stays as a fallback. This replaces the RFC's explicit selection for phones that are already paired. The
  first pairing still needs the user's choice.
- The wait of item 1 is by address, applies to every link this side closed, and is the same on Windows and macOS. It holds for every connect to a known address, a pairing included.
- The check of item 2 runs after 5, 10 and 20 s and then every 30 s, only while the page shows a radio failure. Permission failures and adapters without Low Energy are not checked: time does not change them.
- A phone the user disconnected stays disconnected after Bluetooth returns.
- An automatic try that fails shows only in the list. It is not a failure of the phone's row, because most tried devices are simply other phones.
- One try at a time for the whole page. A device whose address belongs to another remembered phone is passed over.
- A search whose scan ended by itself closes, and the row says to choose Connect. "Stop search" keeps the list open and ends the automatic tries.
- When a searched phone connects, or the pairing panel closes, the search for the next waiting phone starts. A search that found nothing starts no other one, so the page never scans without end.

## Work decisions

Design: detailed — four behaviours share the connect, search and pairing state of one class, and the text of the issue leaves their interplay open.
Planning: detailed — the opt-in for tasks-only planning is absent from the decision policy.
Execution: direct — the tasks change the same class one after another and the device runs need the finished build, so there are no separate deliverables with disjoint write scopes.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the one choice that could invalidate later work, automatic tries, was decided by the owner before the design.
- Reversible: holds — requirements are only modified or added; nothing stored changes its form; the change is one extension release.
- No staged review required: holds — no new dependency, no contract change without the owner's answer, no owner instruction for staged review.
- Re-check: holds
- Batched review: 5 rounds, capped
- Re-check: holds (apply)

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 5 rounds, capped
- Reviewer: claude-opus-5-6 at medium effort for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.").
- The issue has no Start section and no task file, so there was no reconcile step. Its acceptance list was used as the task.
- The 5 s wait also applies on macOS, where the fault was not seen. It costs at most 5 s after a Disconnect.
- Limits that stay and get a documented user step: a wrong phone nearby can delay the right one by up to about 25 s; a finished pairing panel holds an automatic search back until it is closed.
- Out of scope, as the issue says: Windows shows a lost link as connected for up to about 180 s.
- Fixed after the last review round, and confirmed by the check round: Search again kept the list of the old scan, so the page would have tried an old device first and
  could have cancelled a waiting search. Now `openSearch` for a new target and the action `search` clear `listScan` before they wait, unless that scan still runs.
- Low findings of the check round, not fixed in the plan because nothing is fixed after that round. All are rare timing cases, to be weighed when the owning task is implemented:
  - Task 2, `runScan`: Stop search, Search again and Close before the start is answered can leave a scan running to its limit. Suggested: `runScan` stops its scan when the target it began with is gone.
  - Task 2, `openSearch`: a refused start for phone A clears the target of a newer search for phone B. Suggested: clear the target only when it is still the own one.
  - Task 2, `settleScans`: two callers that wait for the same stop can both start a scan. Suggested: check again for a start in flight in the same step as the own start.
  - Task 4, `handleClose`: a device choice that waits for a try survives the loss of the port. Suggested: `handleClose` cancels the choice and resets the tries.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 at medium effort for apply reviews, head review (conductor instruction: "Use claudeAgent/claude-opus-5-6#medium for review.").
- Apply: all four low findings of the planning check round above are fixed in the code.
- Apply: the panel focus enters a new panel only for a phone's search; the real browser check found that the plan's rule took the pairing's last render as one.
- Apply: a connected phone that changed its Bluetooth address can be listed and tried once by another phone's search; the page knows a phone's device only by handle and address, so this is a documented limit, as is the "Start again" tap after the phone app stopped (plan, Task 9 Step 9).

## Questions to the owner

### 2026-12-26: Who picks the phone when its address changed

Question: after sharing or the app restarts, the phone has a new address and the page cannot tell which found device is the known phone. Should the page try the found devices by itself
(recommended), or should the user pick from a cleaner list? Cost of trying: a stranger's Veles phone nearby gets a short connection, which uses one of its eight slots, and
sees this computer's installation id. No code is sent and nothing is trusted before authentication.

Answer: "Try automatically (Recommended)"

## Open Questions

None.

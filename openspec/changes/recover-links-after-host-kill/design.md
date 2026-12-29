## Context

See the Design Summary, the phones' trace and the constraints in `brainstorm.md`. `ReconnectPolicy` owns the cycle of three attempts of each phone. `ConnectorApp.recoverPhone` runs one attempt through `connectAt`, whose `noteRun` records the outcome on the phone's row. `PhoneStates` holds what the page knows about each phone and forgets it with the port in `forgetPort()`.

## Goals / Non-Goals

**Goals:**
- Both phones reconnect without a click after a host kill with a connect in flight.
- The row gives no advice to remove the phone for a refusal that an old link explains.

**Non-Goals:**
- No change of the phone, the native host, the protocol or the 5 seconds wait.
- No change of a Connect by the user or of the tries of a search.
- No shorter recovery: the two connects that Windows refuses stay.

## Decisions

The choices and their reasons are under Key Decisions in `brainstorm.md`. Their form in the code:

**D1. A fourth outcome of an attempt.** `ReconnectOutcome` gets `'renewed'`. `settle` then sets the entry's attempts to 0, arms it with `RELEASE_DELAY_MS` and notifies. The key and the token stay, so a cancel, a suppression or a Connect ends the renewed cycle as any other. The policy itself sets no limit; its caller does.

**D2. Once per phone and port.** `PhoneStates.renewOnce(peerId): boolean` is true the first time for a phone, and then also ends the record of the cycle's attempts (`endCycle`). `forgetPort()` clears it. So `handleClose` does not change.

**D3. The phone's own rejection.** `SessionOpenResult` gets `{ result: 'refused' }`: the session ended during the handshake after the phone sent `preauth_reject`. `SessionManager.handleRecord` marks the session when it gets that record, at once and not in the queue, because the link can end before the queue runs. `authenticateConnection` returns `opened.result` (`'authenticated' | 'refused' | 'failed'`), and `attemptConnect` adds `refused: true` to the failed outcome. The shown failure stays the one generic authentication failure, so the page still names no reason. Only the moment changes: in automatic recovery it comes with the second rejection.

**D4. Who decides.** `connectAt` gets the option `handled?: (outcome) => boolean`. `noteRun` asks it before it notes an outcome; true means that the caller dealt with the outcome and nothing is noted. `recoverPhone` passes a check that is true when the outcome is `refused`, the phone's cycle still exists (`reconnect.hasCycle`) and `renewOnce` agrees; then it returns `'renewed'`. When the user chose Connect meanwhile, `takeOver` has ended the cycle, so the refusal is noted and answers the click.

**D5. No other failure is renewed.** A link that proves another phone, a lost link, `access_denied`, `unreachable`, a timeout, a full limit and a Bluetooth failure stay as they are.

## Risks / Trade-offs

- [A phone that no longer trusts the computer: one more connect, later advice] → Once per phone and port; the second refusal shows the advice.
- [Up to six automatic connects to one phone on one port] → Only after a refusal, and only once.
- [Windows still holds a link after the refusal] → The phone closed it; three attempts over 11 seconds and then the search follow.
- [Any device can send the rejection, because nothing authenticates it] → It gains one more round of connects at most, and no trust.
- [An old link that ends before the rejection arrives is not recognised] → It counts as a failed attempt, as today. The phone queues the rejection before it closes, and all ten rejections of the runs arrived.

## Migration Plan

None: page code only. Rollback is a revert.

## Open Questions

None.

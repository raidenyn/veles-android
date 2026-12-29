## Context

See the Design Summary, the evidence and the constraints in `brainstorm.md`. `SearchTrials` owns the order of the tries and has no knowledge of phones beyond ids; `ConnectorApp` gives it ports. `PhoneStates.waiting` already holds, in order, the phones whose search could not start because another one runs.

## Goals / Non-Goals

**Goals:**
- A lost phone that waits connects in the running search of another phone, without a click.
- The searched phone keeps its search, its row and its panel.

**Non-Goals:**
- No change to when a search starts or ends, to the 300 s limit, or to the three automatic attempts.
- No tries during a search for a phone whose setup is not finished, or during a pairing.
- No change of the authentication: a device still proves that it is one expected phone.

## Decisions

The choices and their reasons are under Key Decisions in `brainstorm.md`. Their form in the code:

**D1. The port gives a list.** `TrialPorts.wanted(): readonly string[]` replaces `string | null`: the searched phone, then the waiting ones; empty when nothing may be tried. `poke()` takes the first phone in the list that has an unused device.

**D2. Marks per phone.** `used` and `failed` are kept for each phone id. `reset()` clears all of them. A device passed over because its address belongs to another phone is used for the phone it was read for only. After a phone had only such devices, `tryNext` pokes again, so that the next phone gets its turn; it does not poke when the addresses could not be read, which would repeat without end.

**D3. The running try knows its phone and its kind.** `active` is `{ handle, peerId, chosen, search }`. `peerId` of the class stays the phone of a running automatic try and `null` for a choice. `choose` gets the phone: `choose(handle, peerId, stillWanted, run)`. It is ignored only when the same device is being tried for the same phone in this search.

**D4. States for one phone.** `states(peerId)` returns the marks of that phone only: `failed`, `next` for a choice for it, `trying` for its own try. The page passes the searched phone, so the panel never shows a try for another phone as its own.

**D5. Who may be tried.** `ConnectorApp.wantedPhones()` has the conditions of today's `wantedPhone()` for the searched phone. When they hold, it adds the phones of `phoneStates.waiting` for which `canTry` and `mayStartWaiting` hold. `offerSearch` pokes the tries after it made a phone wait.

**D6. A choice whose device is taken.** `stillChosen` also returns false when a link that belongs to a phone uses the device. `usedBy` of `search-devices.ts` says so and is exported for this.

**D7. Replay.** `ReplayOptions.answeredAs` maps a request, written as the replay's error names it (`connect d000000000000001`), to the recorded request whose next answer it gets. It is used only when the record has no answer left for the request itself.

## Risks / Trade-offs

- [More connects to foreign phones: one for each lost phone] → At most once per search for each phone; each ends after the first reply, as today.
- [A try for B delays a new device that is in fact A] → One try at a time is the existing rule; the searched phone comes first as soon as the running try ends.
- [A new device is found during a try for B: until that try ends, the panel says to choose A from the list] → Accepted: the user can choose, and the page tries the device by itself next.
- [A loop of pokes without progress] → A repeated poke needs a phone that lost its last unused device or left the list (D2); a unit test covers unreadable addresses.
- [B's row changes to "Connecting…" during a try that may fail] → It is true, and it returns to its earlier text afterwards.
- [The replay answers a connect that no real run answered] → The same case runs on Windows and macOS for this change.

## Migration Plan

None: page code only. Rollback is a revert.

## Open Questions

None.

## Design Summary

When two phones are lost, the page searches for one of them (A) and the other one (B) waits. A found device is tried only for A. When it is in fact B, the try fails, the device is used up for the whole search, and B stays away until A returns or the user clicks.

The change: during a search the page tries each found device for the searched phone first, and then for each phone that waits for its search. "Tried once" is counted for each phone, no longer for the whole search. The search, its panel and its messages stay those of A.

## Outcome

Outcome: ready
Authority: issue #267, which the conductor's start instruction names as the design approval. It fixes the scope and the acceptance. It has no Start section and no task file, so there was no reconcile step.

Assumptions:
- The cause is that `SearchTrials` uses up a device after one try for any phone — proven on 2026-12-29 by a replay of `docs/evidence/otp07-follow-up/273add6/windows/f4/other-fails` with a prototype. In the record, `device-1` (B at its new address) is tried for A 0.2 s after the search started, while B still has two automatic attempts to go. B then runs out of attempts and waits, and nothing more is sent to `device-1`.
- Trying the device again for B in the same search is enough to connect B — proven by the same prototype: B's connect to `device-1` goes out when B's last attempt fails, B connects, A stays "Searching…", and A connects in the same search when its phone shares again. There is one scan in total.
- The page connects again to an address whose link it just closed only after the operating system released it — already so: `connectAt` waits for `releases` (5 s after the page's own close). The prototype sent the second connect after that wait.
- The rest of the behaviour stays — the prototype passed 1031 of the 1032 connector unit tests. The one failure is the replay of `other-fails`: the record has no answer to the new connect.

Constraints:
- Unit tests never sleep and never read the wall clock; the clock is injected (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15, and listed ones get no worse (`.agents/rules/repo-cognitive-complexity.md`).
- No instruction, skill or configuration file names an issue number (`.agents/rules/repo-project-board.md`). `coverage.json` holds `fault` numbers by its own format.
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`. This change adds none.
- No new dependency (`openspec/decision-policy.md`).
- A replay fails on a request that the record does not answer (`openspec/specs/device-case-coverage/spec.md`).
- `docs/device-runs.md` lists exactly the cases that `coverage.json` shows as automated (the same specification).
- The device case `other-fails` is not changed: no longer wait, no removed check (issue #267).
- Device runs follow `docs/device-runs.md`. The devices are shared, so the slot is agreed with the other task threads first.

## Approach and alternatives

**Chosen: one search, tries for all lost phones.** The searched phone comes first, the waiting phones follow in their order.

- **Turn the search over to B** when all devices failed for A. Rejected: A would lose its search and its message, which the acceptance forbids.
- **Learn from the phone's first reply which phone it is.** Rejected: the session layer checks a reply against one expected phone, and this would change the authentication for a problem of the page.
- **Start B's search when A's search ran out.** Rejected: a search lasts up to 300 s, and the case would need a longer wait.

## Key Decisions

- A device is tried at most once for each phone in one search, one try at a time for the whole page.
- Waiting phones are tried only while the searched phone itself may be tried. During a search for a phone whose setup is not finished the user chooses, and the page tries nothing, as before.
- A waiting phone is tried only when no automatic attempt of it is planned or running, it was not disconnected by the user and it is not being removed.
- When a phone starts to wait, the page looks at once at the devices already found.
- The panel speaks about the searched phone only. A try for B shows on B's row as "Connecting…"; in A's list the entry keeps "Did not connect". A failed try for B leaves no trace on B's row.
- A device that the user chooses for A while it is tried for B is next. When B connected through it, the choice is dropped, because the device is B's.
- A full connection limit, a Bluetooth failure or a bridge failure in a try for B ends the tries of the search for all phones, as for A.

## Work decisions

Design: inline — the decisions above and the interface in `design.md` leave no incompatible choice.
Planning: detailed — the policy has no tasks-only row.
Execution: direct — the parts share `search-trials.ts` and one table, and the device runs need the finished code.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the cause and the fix were proven with a prototype before the design.
- Reversible: holds — page logic, tests and documentation only; no requirement is removed or renamed and no data changes.
- No staged review required: holds — the owner answered the open device questions, and no other planned step is an Ask or a Stop.

Re-check: holds
Batched review: 1 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The replay of `other-fails` gets one new option, `answeredAs`: a connect that the old page never made is answered with the recorded answer to a later connect of the same phone. The specification of the replays names this.
- After the fix, automated tests cover the only check of `other-fails`, so it moves to the automated cases. It still runs on both computers for this change.
- A foreign Veles phone nearby can now get one short connection for each lost phone in a search, where it got one in all. The RFC says "each once per search"; its text stays, and `docs/otp-07-connector.md` states the rule for several phones.
- A try that a connection limit refused offers no waiting search; the refused phone keeps waiting. The apply review found that the refused phone's own search could start, which the specification forbids.
- Deferred review findings: closing one lost phone's search during a try for another opens the other one's search (the plan accepts this); one condition in `wantedPhones` has no test that fails without it.
- The browser check ran in the Docker image of the pinned Playwright version, because that version does not support this container's system.

## Questions to the owner

### 2026-12-29: Device runs

The issue has no comment headed `Owner input`. The standing answers cover the lock screen (swipe), the changes and the reboots (never). The missing items were asked in one batch.

- When may the runs use both phones, the PC and the Mac? Answer: "Any time (Recommended)"
- What holds for the Mac, which must be awake and unlocked? Answer: "Stays unlocked (Recommended)" (today and tomorrow; if it is found locked, the owner is asked to unlock it).
- Who answers a system permission prompt? Answer: "Agent on phones" (prompts of the Veles debug app on the phones by adb; prompts on the computers are the owner's).
- What happens when a device case cannot run? Answer: "Ship without it" (the pull request says which case did not run, and that acceptance item stays open).

## Open Questions

None.

## Design Summary

45 device cases check the connector with two phones and two computers. Most of their checks are about our own logic: when the page connects again, what it does with a stale address, what a new port gets. This change covers that logic with tests that run in CI without phones:

1. **Extension:** a replay host in the unit tests reads a recorded log of a real run and answers the page with the recorded results, delays and link ends, on the injected clock. The test phones make fresh encrypted messages.
2. **Browser:** a new script starts Chromium with a simulated Native Messaging host. The host is a real process and plays phones that sign in. The script removes, replaces and kills it, closes the page and the browser, stops the worker and presses the toolbar button.
3. **Native host:** a new Rust test feeds the recorded requests to the core and turns the recorded results into events of the fake Bluetooth backend.
4. **Table:** a file beside the cases names, for every check of every case, the tests that cover it and what only a real device can show. A unit test keeps the table true. Cases that are fully covered are listed in `docs/device-runs.md` and move to the release set.

No product code changes.

## Outcome

Outcome: ready
Authority: issue #265, which the conductor's start instruction names as the design approval. It fixes the three kinds of tests, the table, the scope and the acceptance.

Assumptions:
- The current page can be tested against recorded runs — probe on 2026-12-28 (`probes/recorded-host.ts`) with 32 records of Windows and macOS and a rough driver that only disconnected, shut down and pressed Retry: 18 gave the recorded number of connects, scans and disconnects, for example `34c2a40/macos/radio-off-links-160s` with 54 connects. In the other 14 the user did more in the recorded run. Seven of them were run again with missing clicks or codes: `stop-app` on both platforms then has the recorded number of connects, and so have `ambiguous-address` (17), `connect-to-absent-phone` on Windows and `otp-257-radio-off/search-1`; `service-held` and `radio-off-search` came closer and still lack later clicks. All 32 together took 5 s.
- The host core gives the recorded answers when the fake backend repeats what the system did — probe on 2026-12-28 (`probes/recorded_runs.rs`) with 12 records and 17 host runs: 15 gave the same events in the same order. The other two are explained: in `34c2a40/macos/radio-off-links-160s` an immediate `busy` and a pending failure a few milliseconds apart change places, and in `34c2a40/macos/radio-off-search` the scan must end with `ScanEnded` and its failure instead of `ScanFailed`.
- A simulated host can play phones that sign in, as a real process that Chromium starts — probe on 2026-12-28 (`probes/simulated-host.ts`, `probes/host-browser.mjs`) with Chromium 145 (the version that CI installs) and 159: two phones signed in, a pushed code was shown, a killed host was replaced, the host ended with the page and with the browser, and a code that waited was pulled by a new page.
- A missing, removed or replaced registration can be tested in Chromium — probe on 2026-12-28 with the files of `NativeMessagingHosts` in the test profile: the page named the missing host, Retry connected after the registration, and a removed registration left the running host alone.
- The toolbar button can be pressed in CI — the DevTools command `Extensions.triggerAction` that the device tool uses does not exist in Chromium 145. `chrome.action.onClicked.dispatch` in the worker works in 145 and 159, also after a stopped worker, when it is called through a DevTools session of the browser (`probes/host-browser-worker.mjs`, six of six runs).
- `scripts/test-connector-browser.mjs` cannot simply be added to CI — it passes in Chromium 159, but Chromium 145 closes when the script discards a tab (three of three runs). The new script therefore covers what the table needs.
- The records hold what the tests need — each log line has the time, the port, the direction and the message with aliases for addresses and handles; of a record only its size and hash.

Constraints:
- Unit tests never sleep and never read the wall clock; the clock is injected (`.agents/rules/repo-no-time-based-tests.md`).
- New functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`).
- No instruction file, skill or configuration file names an issue number, a project or a login; tests and the records of a change may (`.agents/rules/repo-project-board.md`).
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`.
- No new dependency (`openspec/decision-policy.md`).
- Committed evidence is not changed. No code, key or raw message of a real phone enters the repository.
- The repository is public: no serial, host name, address, fingerprint, account name or personal path.
- A change to the contract with real devices needs a run on real devices, whatever the table says (`.agents/hooked-rules/repo-real-device-testing.md`). `openspec/specs/real-device-testing/spec.md` counts a case as automated only when `docs/device-runs.md` lists it.
- A new capability needs `docs/dev/specs/<capability>.mdx` and its entry in `docs.json` (`docs/documentation-site.md`).

## Approach and alternatives

**Replay by request, not by time.** The replay host answers each request of the page with the next recorded answer to the same kind of request for the same address, after the recorded delay. Link ends, port ends and radio events come at their recorded times. A replay that sends every recorded event at its recorded time was considered: it breaks as soon as the page asks a second earlier or later than in the record, although the page is right.

**A table in JSON with a check.** A Markdown table was considered. It reads better, but nothing would notice a renamed test or a new case. The list in `docs/device-runs.md` is for people, and the check compares both.

**A new browser script.** Extending `test-connector-browser.mjs` was considered. It replaces the native port inside the page, so it cannot show how Chrome starts, loses and replaces a host, and it does not run in the Chromium of CI.

## Key Decisions

- A check is covered when the code that produces its result runs in the test. What a recording or a simulation replaces stays a `device` reason, unless another case is about exactly that: `delivery` shows on real devices that phones connect and codes arrive, so a case that only adds page logic to that is fully covered.
- A row can have tests and a reason at the same time: our side is tested, the rest needs a device. Such a case is not automated.
- A check that fails today because of a known fault is marked with the issue (#267, #268), and its case is not automated.
- Rows about Android are in the table from the start, marked for the Android task (#266), so that every case has a row.
- 21 cases are fully covered and move to the release set; 24 stay (design D3).
- The browser tests wait for states. Chromium runs on real time, and the page waits 5 s before its first connects, so the script starts its parts in separate browsers at the same time.

## Work decisions

Design: detailed — which checks count as covered, and how a replay treats a request that comes at another time than recorded, could be decided in incompatible ways.
Planning: detailed — the policy has no tasks-only row, and the tests share the replay host and the table.
Execution: direct — the table, `package.json` and the replay host are shared by all parts.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the assumptions of all three kinds of tests were probed before the design.
- Reversible: holds — only tests, a table and documentation are added; no requirement is removed or renamed.
- No staged review required: holds — no planned step is an Ask or a Stop.

Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The issue has no Start section and no task file, so there was no reconcile step. The issue text is the task.
- No run on real devices is planned: no product code and no contract changes. `docs/device-runs.md` was read; no item of its checklist is needed.
- `scripts/test-connector-browser.mjs` stays as it is and outside CI, because the Chromium of CI closes when it discards a tab.
- The probes stay in `probes/` of this folder as the starting point of the implementation. They are not reviewed test code, and nothing runs them.
- Moving 21 cases to the release set means that a task that changes their behaviour no longer runs them on devices, unless it touches the contract with real devices.
- Apply: the `ambiguous-address` replay uses one order of the two phones; `service-held` asserts the product's general text for a refused link; the replay drops a found device of a stopped search, as a host does.
- Apply: the host replay reports no released link when the record refuses the next connect to that address as busy.
- Apply: the macOS replay of `radio-links` uses `otp-257-radio-off/links-1`, the run after the host fault was fixed.
- Apply: the helpers of the browser script are in `scripts/host-browser/`, where the lint settings know the Node globals.
- Apply review: 2 rounds, no open critical or high finding. Left open, low: `coverage.ts` accepts a test name in a comment or a skipped test; `replacement.mjs` prints one line before the next check shows it; five ending replays do not compare the number of connects; on macOS the first code of `one-phone-fails` comes before any failed try; one assertion of the damaged-store unit test cannot fail.

- Head review: 1 round, no critical or high finding. Both low ones are fixed: the table check now names the check in its messages, and `remove-phone` names a test of a removal that the computer starts.

## Questions to the owner

None.

## Open Questions

None.

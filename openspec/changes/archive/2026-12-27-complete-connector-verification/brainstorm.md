## Design Summary

Issue #127 collects what OTP-07 left open before Gate C: six families of connector cases that were never proven on real computers, and two
review findings. The change has four parts.

1. **Fix: a second connector tab finds the owner after a worker restart.** The service worker keeps the owner tab only in memory. After a restart it
   answers "no owner", so the second tab cannot focus the first one. The worker will ask the open connector pages who owns the bridge, and
   takes the window of the owner tab from Chrome and not from its record.
2. **Audit: every message to the bridge is checked by the independent oracle.** The oracle checks one happy path today. It becomes an auditor that sees both
   directions of a port, keeps its own negotiation phase and handles, and runs on every fake port of the connector tests.
3. **Tool: a tap on the real port.** A script wraps `chrome.runtime.connectNative` in the unmodified extension, logs every message without
   private data, and can close the port, hold messages back and replay old ones. The auditor and small evaluators judge the log.
4. **Runs: the six families on Windows and macOS** with two phones, a ledger with one line per item and platform, and an adjudication by an agent that ran nothing.

## Outcome

Outcome: ready
Authority: the start instruction of the conductor run says that the task of issue #127 is the design approval; the issue records the owner decision of
2026-11-04; the owner answered the three open questions on 2026-12-26, see "Key Decisions".
Assumptions:
- The focus defect is real: in Chrome for Testing 159 (Linux, built extension) a second tab focused the owner before the worker was stopped, and not after it ("Close this
  tab and use the existing connector"); no second port opened — probe of 2026-12-26 with `ServiceWorker.stopAllWorkers`.
- A page script that runs first can wrap `chrome.runtime.connectNative` of the unmodified extension: the wrapped function was called once by the owner page — same probe.
- Without Web Locks a restarted worker would grant a second owner, because `claim` sees an empty record — `ConnectorOwnershipCoordinator.claim`.
- The PC gives administrator rights, a logged-in console session and one Bluetooth adapter; both phones answer `adb`; the Mac answers, its Bluetooth is on and
  processes over SSH are trusted for Accessibility — read-only probes of 2026-12-26.
- Bluetooth off, no adapter and an exclusively opened service were produced on Windows before, with the helper scripts in the repository; disabling the adapter worked only after a reboot —
  row W-10 of `docs/otp-23-requirements-matrix.md`, `native-bridge/feasibility/evidence/otp23-rest-2026-10-30/windows-reboot/`.
- Denied access and its recovery were produced on macOS with the Settings switch, without a reset — row M-04 of the same matrix, for the host of OTP-23.
- `sent` confirms only the local write, so a stopped phone app does not keep a `send` pending; a connect to an address that nobody answers stays pending for up to about 20 s —
  OTP2-BRD-022.5 in `protocol/docs/veles-v1.md`; `design.md` of `2026-12-26-close-reconnect-recovery-gaps`.
- A message with an unknown handle on the current port closes the port — `rejectInvalid` in `web-extension/src/connector/port.ts`; the contract asks for it (OTP2-BRD-011).
- The abrupt end of the pipe leaves no channel for the host's own outcomes — owner decision of 2026-11-02, quoted in `native-bridge/host/acceptance/cases.json`.
Constraints:
- No existing result is raised, repeated or rewritten; a simulation is no physical verdict — issue #127.
- Isolation, reconnect and page texts — `openspec/specs/multi-peer-isolation/spec.md`, `openspec/specs/chrome-connector-page/spec.md`.
- No change of contract logic and no new dependency — `openspec/decision-policy.md`.
- macOS test runs use `VelesOtpDebug.app` with its recorded requirement, started by Chrome; no reset of a permission — `.agents/rules/native-bridge-test-app-tcc.md`. The one
  permitted switch is the owner's answer below.
- Signing keys are reused; no uninstall and no data clear on the phones — `.agents/rules/repo-signing-keys.md`, `android/AGENTS.md`.
- Unit tests use injected clocks — `.agents/rules/repo-no-time-based-tests.md`. New functions score at most 15 — `.agents/rules/repo-cognitive-complexity.md`.
- Debug tools stay out of releases — `openspec/specs/multi-peer-isolation/spec.md`.
- A real Chrome and real phones before done — `.agents/hooked-rules/repo-real-device-testing.md`.
- Evidence holds no code, key, installation id, address, raw handle or hint, account name or serial number — issue #127.

## Approach and alternatives

Chosen: one small product fix, one test auditor, one development script, then the runs on one frozen commit.

- **Store the owner in `storage.session`** — rejected: the record can be stale after a tab closed while the worker slept, so the page must be asked anyway.
- **Reuse the launcher's ping for the focus** — rejected: its answer has no document id, so the owner record would stay empty and a page without Web Locks could become a second owner.
- **A relay between Chrome and the host** that records all bytes — rejected: the launch would no longer be the production one. The owner left the strict proof to #125.
- **A patched extension for the runs** — rejected except for one case: the wrapper needs no change of the package. Only "incompatible bridge" needs a build that offers another API version.
- **The acceptance driver of the host (`native-bridge/host/scripts`)** — rejected: it drives its own small extension and not the connector, and its case definitions belong to #125.

## Key Decisions

- **Owner decision, 2026-12-26, macOS permission:** "I may switch it by script". One switch, `VelesOtpDebug` under Privacy & Security > Bluetooth, off and on again. No reset. A password or a new prompt still needs the owner.
- **Owner decision, 2026-12-26, disruption:** "Do all with Bluetooth but never reboot." Bluetooth of both computers may go off and on and the PC's adapter may be disabled. Neither computer is ever rebooted.
- **Owner decision, 2026-12-26, exceptions:** "Approve all three (Recommended)": (1) no adapter on macOS, (2) a service locked by another program on macOS, (3) strict proof of the last stdout byte and the pipe closure, which stays with #125.
- When Windows asks for a reboot to disable the adapter, the script enables it again at once and the item is `NOT RUN`. The owner is then asked for a disposition; nothing assumes it.
- The worker asks for the owner only when it has no living record. A page answers only while it owns the bridge.
- The auditor collects violations and a global check after each test reports them. An exception inside `postMessage` would be caught by the port and look like a failed post.
- A pending request in the runs is a connect to the old address of a phone that changed it: the host itself holds it. In the same way for all five closing cases.
- A delayed event cannot be made by Chrome on demand. The tap keeps real events of the old port and gives them to the old port's listeners later. The ledger calls this "injected at the real port's boundary".
- `VelesOtpDebug` is the only signed identity that exists. The macOS verdicts say so and claim nothing for a release identity.

## Work decisions

Design: detailed — the message between worker and page, what the auditor enforces and what each case proves could be decided in incompatible ways.
Planning: detailed — the opt-in for tasks-only planning is absent, and the runs depend on the fix, the tool, the review and one frozen commit.
Execution: direct — the tool uses the auditor, and the runs share the same phones and computers, so there are no disjoint parts.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the choices that could invalidate the runs were settled by the owner's answers and by the probe before the design.
- Reversible: holds — one requirement is added; nothing stored changes its form; the device settings that the runs change are restored in each run.
- No staged review required: holds — no new dependency, no contract change, the permission and the disruption are already answered, no owner instruction for staged review.
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The issue has no Start section and no task file, so there was no reconcile step. Its checklist is the task. All issues it depends on (#88, #89, #90, #101) are closed.
- The wrong window after the owner tab was moved is fixed together with the lost record: both are the same focus request.
- The second tab says that the other tab was focused only when Chrome confirmed it.
- Results of #101, #208 and #241 are reused by link where they cover the same case; the ledger names their commit.
- Apply, whole-branch review: 3 rounds, clean (8 important findings, then 1; all fixed).
- Apply: two low findings were fixed with the important ones, because one blocks a device case and one stores part of a label.
- Apply, whole-branch review, low findings left: `hold()` does not hold the end of a port; the log has the driver's and the page's clock; `stopWorkers` accepts any stopped version; some `foundEarlier` calls are redundant; after `closeTab` the 250 ms rule of a crossed post uses the driver's clock; `noPort` does not require that no port opened; a first wait may match an earlier event of that type; a picture does not cover a pairing code typed and not yet sent.
- Apply: tests that connect to a phone without playing the search tell the auditor about the device (`foundEarlier`); no audit rule was changed for a test, and no unit-test port is exempt.
- Apply, device runs: the Windows run showed "Connected without codes" on a row while the user's disconnect closed its link (older than this change). Fixed test-first in `connector.ts`, as the plan says for a defect that a run shows; the commit under test moved from 72aa368 to 02d10a1.
- Apply, device runs: radio off while a pairing search ran showed no "Turn Bluetooth on" and left both phones disconnected, because the bridge ends that scan without a failure and an open pairing panel starts no search. Fixed test-first in `connector.ts`: after the automatic attempts the page looks at the radio once.
- Apply, device runs: after "Shut down" on macOS the Reconnect button stayed disabled until a reload, because the host's exit reached the page before the page closed its port. Fixed test-first in `connector.ts`: a port lost during a shutdown ends the shutdown.
- Apply, review of the device-run fixes: a shutdown that fails on a lost or broken port left Reconnect disabled; a pairing search that the user stopped was taken up again by the radio check; the check's radio failure left the doubt about a phone's address. Each fixed test-first. Not changed: the finished pairing panel gets no radio check, because the spec says that no search starts behind it; Connect shows the radio then.

- Apply, rounds 4 and 5 of the whole-branch review: the fixes of the device runs; 3 findings, all fixed; round 5 clean.
- Apply, after the adjudication: the kill, late-event and radio-search rows that did not show their claim were run again on 34c2a40 rather than downgraded.
- Head review, round 1: the docs named the wrong cases as accepted by the owner and dated the resolution a day early; a pairing search that reached its limit was taken up again by the radio check. All fixed, the code test-first. The page changed after the device runs: this fix has a unit test and the packaged Chrome check, no phone run.
- Head review, round 2: no critical or high finding. Both low ones fixed: the host's stop can arrive just before the page's own limit, and the evidence called 34c2a40 the final code.

## Questions to the owner

### 2026-12-26: The Bluetooth permission on the Mac

Question: the denial case needs the Bluetooth switch of the signed test app `VelesOtpDebug` turned off and on. Do you do it when asked (recommended), may a script do it, or is the case left out?

Answer: "I may switch it by script"

### 2026-12-26: Disruption of the computers

Question: the error cases turn Bluetooth of both computers off and on and disable the PC's adapter, which needed a reboot in October. All but ask before a reboot (recommended), all with the reboot, or Bluetooth toggles only?

Answer: "Do all with Bluetooth but never reboot."

### 2026-12-26: Three parts that cannot be produced here

Question: are these approved as recorded exceptions: (1) no adapter on macOS, (2) a service locked by another program on macOS, (3) strict proof of the host's last stdout byte and pipe closure, left to #125?

Answer: "Approve all three (Recommended)"

### 2026-12-27: Three cases that were not run

Question: how should #127 close the macOS permission case, Windows without an adapter and the macOS ambiguous
address: a follow-up issue and ship (recommended), run the permission test first, or accept and drop them?

Answer: "Accept and drop them"

## Open Questions

None.

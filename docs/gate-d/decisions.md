# Gate D: the owner's decisions

The questions that the owner answered on 2026-12-29 while the release candidate review was planned, and on 2026-12-30 during
its second round, each with its options and the owner's words, copied exactly. `matrix.json` and `findings.json` quote these words. No answer here accepts or rejects
Gate B or Gate D: both stay open until the owner says so.

## How to split Gate D

Date: 2026-12-29. The signed candidate can be built only by the owner from `master`, after the pull request of this work.
Options: prepare here and accept the candidate in a follow-up; sign from this branch; use today's `master` as the candidate.

Answer: "Prepare, then candidate (Recommended)"

## Who reviews

Date: 2026-12-29. The answers were recorded as the owner's exception: an independent agent review, not a professional external audit.

Answer on the reviewers: "Independent AI models (Recommended)"

Answer on the models: "Astra 6.3 Medium"

## Signing identity

Date: 2026-12-29. Notarization, stapling, Gatekeeper and public trust are recorded as not met. A follow-up issue tracks real
certificates before general distribution.

Answer: "Self-signed, as exception (Recommended)"

## Chrome Web Store ID

Date: 2026-12-29. Starting the installed bridge, the exact-origin check and the update matrix cannot run on a signed candidate,
and Gate D stays open until the ID is set.

Answer: "Keep the placeholder for now"

## Benchmark devices

Date: 2026-12-29. Minimum: OnePlus 6T (Snapdragon 845). Median: NE2215 (Snapdragon 8 Gen 1). Browsers: Chrome on the owner's
PC and MacBook. The report says that slower phones were not measured.

Answer: "The devices we have (Recommended)"

## Known defects of the connector

Date: 2026-12-29. Gate D was to record two known defects as the owner's exceptions, named by the user documentation. Both were
fixed on `master` before the plan of this work, so neither needs an exception.

Answer: "Accept as known limits"

## Devices in this task

Date: 2026-12-29. Both phones, the PC and the Mac, whenever no other task holds them, until this work is merged. The owner keeps
the Mac awake and unlocked and answers system prompts when asked. A run that cannot happen is asked about and waited for.

Answer: "Use all, wait if blocked (Recommended)"

## Replacement for a reviewer that declined

Date: 2026-12-29. GPT-6.3 Astra declined parts 1 (protocol and cryptography) and 2 (native host) as adversarial vulnerability
discovery and read no code. Its part 3 (installers) accepted no surface and called itself a partial compliance review, so its
"0 findings" is no review result. Options: Kimi K3.1 Pro, Gemini Hydrogen, Claude Opus 5.6, or conformance only by Astra.

Answer: "Try Sol 692"

The answer was read as GPT-6.2 Sol, the closest model available; the owner was told so. Sol reviews part 3 too.

## Cryptographic analysis that Sol declined

Date: 2026-12-29. GPT-6.2 Sol reviewed the protocol code but declined the analysis of the SPAKE2 profile, the password
transform, the reconnect and record protection and the guessing limits. Options: Kimi K3.1 Pro, Gemini Hydrogen, Claude Opus
5.6, or record it as not reviewed. The question said that Claude models are co-authors of much of this code.

Answer, for what Sol declines in every part: "Claude Opus 5.6"

## Another app can post a text that looks like a bank message

Date: 2026-12-29. The review calls it a medium finding (PRIV-03); an open feature would limit each bank to chosen source apps.
Options: leave it to that feature and record an exception; build the feature here; keep it separate but wait for it.

Answer: "It's not an issue"

The finding is closed by the owner; the feature stays a normal request.

## Publishing while Gate D is open

Date: 2026-12-29. The review calls it a medium finding (INST-06) that the publish workflow does not look at the Gate D decision.
Options: show the decision and the open rows before the approval; block publication until the matrix is accepted for exactly
these files.

Answer: "Warn before approval (Recommended)"

## Record type and length are visible over the air

Date: 2026-12-29. Finding CRYPTO-02 (low). Options: document it as a limit; pad the length later; hide length and type later.

Answer: "Document as a limit (Recommended)"

## Gate B was never decided

Date: 2026-12-29. The issue of Gate B is closed with all 38 cases `NOT RUN`. Options: map the cases to later evidence and run
the rest on the signed candidate; run all 38 again; accept now.

Answer: "Reuse later evidence (Recommended)"

This work maps the cases; what has no evidence is run in the follow-up, where the owner decides Gate B and Gate D together.

Reading made during this work, not an answer of the owner: four of those cases need debug-only controls, so they run on the
debug app and development extension built from the candidate's commit, not on the signed candidate. The cases are listed in
the Gate B runbook. The owner sees this before the decision on Gate B.

## Early versions while Gate B is open

Date: 2026-12-29. The specification of the protected pull forbids publishing a production extension before Gate B is accepted.
Options: allow early versions with a warning; keep the rule and refuse in the publish job.

Answer: "Yes, with a warning (Recommended)"

Reading of this answer: the approval page shows Gate B and Gate D as open, and the release notes say that it is not the stable
release. A combined release always holds the app too, so the answer also replaces the condition of the design entries for the
Android app that it is not used or published before Gate B.

## A clock set backwards while a copy request is under way

Date: 2026-12-30. Finding PRIV-05 (medium). A computer clock that is set backwards while the request of an automatic copy is
under way lets an expired code be copied, by at most the time that message was under way. Options: accept it with one more
privacy check of the last fix; accept it without one; redesign the copy so that the worker asks the page again before it
writes.

Answer: "Accept, one more check (Recommended)"

Recorded as a known limit. The sixth privacy review then described it: the limit covers the time from the page's reading of
the time left to the worker's receipt.

That span also holds the moments before the message is sent, which the question did not name. The sixth review reported this
as a finding of its own (PRIV-13).

Date: 2026-12-30. Finding PRIV-13 (low). Accept the wider limit too: it holds any pause of the page between reading the time
left and sending the request?

Answer: "Accept it (Recommended)"

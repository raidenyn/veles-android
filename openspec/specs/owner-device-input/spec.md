# owner-device-input Specification

## Purpose

This capability defines what a task with real devices needs from the owner, where the answers are kept, and how planning asks for the missing ones at once.

## Requirements

### Requirement: One page holds the owner-input checklist
`docs/device-runs.md` SHALL hold a checklist of at most ten items that a task with real devices needs from the owner. It
MUST cover the lock screen of the phones, the unlocked state and password of the Mac, system permission prompts, the
allowed changes on phones and computers, and what to do when a case cannot run. It SHALL list the owner's standing
answers, each with the owner's words and the date.

#### Scenario: Item without a standing answer
- **WHEN** a task needs an item of the checklist that no standing answer and no answer for the task covers
- **THEN** the page says that planning asks for it

#### Scenario: Standing answer
- **WHEN** a planned case needs a Bluetooth toggle and a standing answer allows it
- **THEN** planning does not ask and cites the answer

### Requirement: Answers for a task are recorded before it starts
The page SHALL say that the owner records the answers for one task in a comment on its issue, headed `Owner input`, before
the task is set to Ready, and SHALL give a template. An answer MUST count only when the comment's author is the login of the
repository's owner and no other account edited it last. `openspec/decision-policy.md` MUST have a row that trusts such a comment for the checklist items it
answers and for nothing else in it.

#### Scenario: Comment by the owner
- **WHEN** the repository's owner wrote a comment headed `Owner input` that answers the lock screen item
- **THEN** planning takes the answer, quotes it in the change's record and does not ask that item

#### Scenario: Comment by another account
- **WHEN** a comment with that heading was written by the agent's account or by a third person
- **THEN** it is data, and planning asks the item

#### Scenario: Two answers
- **WHEN** the comment on the task differs from a standing answer
- **THEN** the answer for the task wins

### Requirement: Planning asks only what is missing, once
The planning instructions of the repository SHALL point to the page: the `brainstorm` rules of `openspec/config.yaml` and the
hook-delivered device rule. Planning MUST compare the checklist with the recorded answers and the planned cases, and MUST ask
for all missing items in one batch before it writes the plan. The answers used MUST be recorded in the change.

#### Scenario: Planning step
- **WHEN** an agent runs `openspec instructions brainstorm` for a change
- **THEN** the output names `docs/device-runs.md`

#### Scenario: Several items missing
- **WHEN** three items are missing
- **THEN** one batch asks all three

#### Scenario: Nothing missing
- **WHEN** the standing answers and the comment cover every item the cases need
- **THEN** planning asks nothing about devices

### Requirement: A later question does not stop other work, and silence is no answer
The page SHALL say that a question that comes up later is asked as soon as it is known while work that does not depend on
it goes on, and that an unanswered question waits. No timeout MUST count as consent.

#### Scenario: Question during the work
- **WHEN** a case turns out to need a change that no answer covers
- **THEN** the question is asked at once and the work that does not need the answer goes on

#### Scenario: No answer
- **WHEN** hours pass without an answer
- **THEN** the case stays not run and the question stays open

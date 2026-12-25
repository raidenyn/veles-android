# otp-protected-push Specification

## Purpose

Which new OTP events the phone sends by itself, to whom, how delivery is confirmed or given up, and how loss is repaired.

## Requirements

### Requirement: New events are pushed to every connected computer
When a matched OTP becomes a new desktop event and the delivery policy allows delivery at that moment, the phone MUST
queue a reference to it for every open `full` session, each on its own. It MUST NOT queue an event that the policy blocks
when it is offered, an event the buffer did not add, or anything for a session of another class. A computer that is
not connected gets no push.

#### Scenario: Two computers
- **WHEN** two computers have full sessions, the policy allows delivery and a new OTP arrives
- **THEN** each receives one `push_event` with the same event id

#### Scenario: Phone is locked
- **WHEN** the policy is `Unlocked only`, the phone is locked and a new OTP arrives
- **THEN** no computer receives a push, also not after an unlock, and a pull after the unlock returns the event

#### Scenario: Same message again
- **WHEN** a message that is still buffered is offered again
- **THEN** no second push is queued

#### Scenario: Session that is not full
- **WHEN** only an activation-recovery session is open and a new OTP arrives
- **THEN** nothing is sent on it

### Requirement: Eligibility is checked again directly before encryption
The phone MUST read the delivery policy, the phone state and the event's expiry inside the session's own send step,
directly before each push and each retransmission is encrypted. It MUST drop the reference and send no event data when the
event was evicted or expired, when the policy now blocks delivery, or when sharing was disabled. Until then the queue MUST
hold only the event's id. The pushed lifetime MUST be the whole seconds left at that moment.

#### Scenario: Locked while waiting
- **WHEN** an event waits behind an unanswered push and the phone is locked before its turn
- **THEN** the event is dropped and never sent as a push

#### Scenario: Locked before a retransmission
- **WHEN** a push is unanswered and the phone is locked before 10 seconds have passed
- **THEN** no retransmission is sent and the reference is dropped

#### Scenario: Evicted or expired while waiting
- **WHEN** a waiting event is evicted by newer ones or reaches its lifetime
- **THEN** it is dropped and the next live event is sent

#### Scenario: Sharing disabled
- **WHEN** sharing is disabled while events wait
- **THEN** none of them is sent

### Requirement: Only an acknowledgement confirms delivery
The phone MUST treat a push as delivered only after a valid `event_ack` for that event arrived on the same session. A
completed transport write MUST NOT count. An acknowledgement of the same event after a pull MUST settle the push too. A
repeated or unknown acknowledgement MUST change nothing. The phone MUST NOT store a delivery result.

#### Scenario: Written but not acknowledged
- **WHEN** the transport reports that a push was written and no acknowledgement arrives
- **THEN** the push stays unanswered

#### Scenario: Acknowledged by a pull
- **WHEN** a pull answer and an unanswered push hold the same event and the computer acknowledges it once
- **THEN** the push is settled and not repeated

#### Scenario: Acknowledgement of an earlier session
- **WHEN** a session ended with an unanswered push and its acknowledgement is replayed in a new session
- **THEN** no work of the new session is settled and the new session ends

### Requirement: Bounded retransmission
The phone MUST have at most one unanswered push per session. When 10 seconds of the monotonic clock pass without an
acknowledgement it MUST send the same event as a new record with the next sequence number, at most 3 times. When 10
seconds pass after the last one, it MUST drop the reference, MUST keep the session open and MUST go on with the next event.
A session's queue MUST hold at most 16 references; when it is full, the newest MUST NOT be queued.

#### Scenario: Never acknowledged
- **WHEN** a computer acknowledges nothing for 40 seconds
- **THEN** the event was sent four times with increasing sequence numbers, its reference is gone, the session is open and
  the event can still be pulled

#### Scenario: Second event waits
- **WHEN** two events arrive and the first is not acknowledged
- **THEN** the second is sent only after the first was acknowledged or dropped

#### Scenario: Shared trace
- **WHEN** the shared trace `st-rec-push-retransmit-drops-after-max` runs against the phone's queue and session engine
- **THEN** its required effects occur and the session is open at the end

### Requirement: Computers do not affect each other or the phone
A slow, silent, failing, disconnected or revoked computer MUST NOT delay or prevent the push to another computer, and MUST
NOT delay or change the phone's own notification. When a session ends, its references MUST be discarded. No reference
and no result MUST survive the session, the sharing service or the process.

#### Scenario: One silent computer
- **WHEN** one of two computers never acknowledges and three OTPs arrive
- **THEN** the other receives and acknowledges all three without waiting

#### Scenario: One computer is revoked
- **WHEN** a computer is revoked while events wait for it
- **THEN** it receives nothing more, and the other computer's pushes continue

#### Scenario: Push fails
- **WHEN** the push path throws or its transport refuses a record
- **THEN** the phone's own notification is unchanged and at most that session ends

### Requirement: Loss is repaired by a new session and a pull
Neither side MUST accept a gap, a repeat or a changed order in the record sequence. After a lost push or a lost
acknowledgement Chrome MUST start its automatic reconnect without a user action, and the opening pull of the new session MUST return the events that are still live
and allowed. A phone that ended its session on such a loss sends nothing more and the link stays up, so Chrome MUST
treat its silence as the same loss. Expired, evicted or blocked events MUST NOT be returned, and a revoked computer MUST NOT get any. Chrome MUST stop after three such
reconnects to a phone in a row when none of the new sessions answered a pull.

#### Scenario: Push lost after the local callback
- **WHEN** the phone's transport reports success for a push that never reaches Chrome
- **THEN** the push is not treated as delivered, the retransmission ends the session, and Chrome reconnects and pulls the event

#### Scenario: Acknowledgement lost
- **WHEN** Chrome accepted a push and its acknowledgement is lost
- **THEN** Chrome acknowledges the repeated push, the session ends, Chrome reconnects and pulls, and the history holds the event once

#### Scenario: Silent phone
- **WHEN** the phone ended its session without repeating a push, so nothing reaches Chrome for 180 seconds
- **THEN** Chrome ends the session, reconnects without a user action and pulls

#### Scenario: Repeated, reordered or missing record
- **WHEN** a protected record arrives twice, out of order, or after a missing one
- **THEN** the receiving side ends the session and uses nothing from that record

#### Scenario: One fragment lost
- **WHEN** one fragment of a push is lost and the phone sends its next record
- **THEN** the incomplete push is not used and the session ends

#### Scenario: Sequence broken again and again
- **WHEN** a phone breaks the record sequence in four sessions in a row and none of them answered a pull
- **THEN** Chrome reconnects after the first three and then waits for the user

#### Scenario: Connected again after a user disconnect
- **WHEN** the user disconnects a phone, connects it again by hand, and a push is then lost
- **THEN** Chrome reconnects by itself

#### Scenario: Removal under way
- **WHEN** the record that shows the gap arrives while Chrome waits for the answer to a removal request
- **THEN** Chrome does not reconnect to that phone

#### Scenario: Ended for another reason
- **WHEN** Chrome ends a session because of a revocation, a removal, an identity reset or malformed content
- **THEN** it does not reconnect by itself

#### Scenario: Link lost during a push
- **WHEN** the link drops while a push is unanswered and the computer connects again before the event expires
- **THEN** the pull returns the event and the phone does not repeat the old push

### Requirement: Chrome merges and acknowledges a push
In a `full` session Chrome MUST validate a `push_event` with the same bounds as a pulled event, including the
authenticated phone's id. It MUST merge a valid event into the history first and then send one `event_ack`, also for a known
event and for a remaining lifetime of 0. A malformed push MUST end only that session, with nothing stored or acknowledged, an
error shown and no automatic reconnect. A push MUST NOT settle an outstanding pull.
A second push of one event in the same session means that the phone missed the acknowledgement. Chrome MUST acknowledge
it, then end the session and reconnect.

#### Scenario: Repeated push
- **WHEN** a push of an event arrives a second time in one session
- **THEN** Chrome acknowledges it, ends the session, reconnects without a user action and pulls, and the history holds the event once

#### Scenario: New code appears
- **WHEN** a valid push arrives while the connector page is open
- **THEN** the page shows the code without a user action and one `event_ack` is sent

#### Scenario: Known event
- **WHEN** a push holds an event that is already in the history
- **THEN** it is acknowledged again and shown once

#### Scenario: Push during a pull
- **WHEN** a push arrives between a pull request and its answer
- **THEN** the push is stored and acknowledged, and the later answer settles the pull

#### Scenario: Another phone's id
- **WHEN** a push holds an installation id other than the authenticated phone's
- **THEN** nothing is stored or acknowledged and the session ends

### Requirement: The phone reports its policy
The phone MUST send `phone_policy_state` with `response_to_pull` clear when a `full` session starts, and directly before a
push when the policy or the phone state differs from its last report on that session. The eligible flag MUST match the policy
and the reported state. A report MUST hold no event data.

#### Scenario: Session start
- **WHEN** a full session opens while the phone is locked and the policy is `Unlocked only`
- **THEN** the phone reports that policy, a locked phone and not eligible

#### Scenario: Unlocked since the last report
- **WHEN** the phone was unlocked after its last report and a new OTP arrives
- **THEN** the phone sends a new report and then the push

#### Scenario: Unlocked after a blocked pull
- **WHEN** a pull was answered with a blocked report, the phone is unlocked and a new OTP arrives
- **THEN** the phone sends a new report and then the push

#### Scenario: Nothing changed
- **WHEN** two pushes follow each other with the same policy and state
- **THEN** no report is sent between them

### Requirement: A push does not disturb a mutual removal
From the moment the phone's user starts a mutual removal, the phone MUST send no push or retransmission on that session. It
MUST send `removal_request` only when no push is unanswered.

#### Scenario: Removal during an unanswered push
- **WHEN** the user removes a computer while a push to it is unanswered and the acknowledgement arrives
- **THEN** the removal request follows the acknowledgement and the removal completes

#### Scenario: No acknowledgement
- **WHEN** the unanswered push is not acknowledged either
- **THEN** no retransmission is sent and the removal request follows when it would have been due

#### Scenario: New OTP during a removal
- **WHEN** a new OTP arrives while the removal waits for its response
- **THEN** that computer gets no push and the removal completes

#### Scenario: Removal while a push is prepared
- **WHEN** the removal starts while the phone reads the policy for a push
- **THEN** either that push is not sent, or the removal request waits until it is settled

### Requirement: No OTP content outside the session and the page
Code, merchant and amount of a pushed event MUST NOT appear in a log, a diagnostic entry, a file, browser storage or an
error text on either side. The phone's log lines about pushes MUST hold only the outcome.

#### Scenario: Log and storage scan
- **WHEN** an event was pushed, and the phone's log, the app's files, the connector's diagnostics and the extension's storage are searched for its code and merchant
- **THEN** none of them contains either value

## ADDED Requirements

### Requirement: Several cases run in one session
The tool SHALL run a list of cases in one call. A case MAY take over the open page and links of the case before it, without a new
connection, only when both are written for it and the case before it passed, left one page and one port open, both phones
connected and no change open. Otherwise the next case MUST start fresh. A case that always needs a fresh start MUST say why in its file.

#### Scenario: Cases without a new connection
- **WHEN** a session runs three cases that can take over a page
- **THEN** both phones connect once, except where a case itself ends a link

#### Scenario: Case that needs a fresh start
- **WHEN** a case changes the stored address before the page opens
- **THEN** its file says so, and the session closes the page and starts it fresh

### Requirement: A session is checked before its first step
The tool MUST check all cases of a list before a device is touched, and MUST find a passed rehearsal for each long case before the
first step of the first case. It MUST report all problems together.

#### Scenario: Mistake in the last case
- **WHEN** the last case of the list names an unknown action
- **THEN** the tool names the case and the step and no device was touched

#### Scenario: Long case without a rehearsal
- **WHEN** the second case of a list needs a rehearsal that is missing
- **THEN** no case starts, and the tool names the command that rehearses

### Requirement: Each case of a session keeps its own record and verdict
Each case of a session MUST have its own folder with the same files as a run alone, and its verdict MUST come from the same judge
and the same checks. Messages of a case before it MUST NOT answer a wait of the case. The session MUST record the verdict, the
kind of start and the seconds of each case and the total time. The call MUST succeed only when every case ran and is clean.

#### Scenario: Same verdicts
- **WHEN** at least three cases run alone and then in one session with the same setup
- **THEN** each has the same verdict both times

#### Scenario: Old message
- **WHEN** a `connected` message arrived in the case before, and a step of the next case waits for one
- **THEN** the step waits for a new message

### Requirement: A shared ending counts for every case that left it
A case that hands its page on SHALL leave its ordinary ending to the end of that chain of cases. It MUST be clean only when the
ending ran there and was clean too. An ending that differs from the ordinary one in a step, a time or a forbidden message MUST stay in its own case. Until then its record MUST NOT be clean, and it MUST name the case that ran the ending.

#### Scenario: Clean ending
- **WHEN** three cases share a page and the ending after the third is clean
- **THEN** each of the three that passed its own steps is clean and the first two name the third

#### Scenario: Longer window at the end
- **WHEN** a case ends with a window of 65 seconds after a disconnect
- **THEN** it runs its own ending and hands no page on

#### Scenario: Page that cannot be handed on
- **WHEN** a case cannot hand its page on, runs its own ending, and a `connect` is posted there
- **THEN** the case is not clean

#### Scenario: Chain that breaks
- **WHEN** the third case fails before the ending
- **THEN** the first two are not clean, and the output names them as cases to run again

#### Scenario: Killed session
- **WHEN** the process is killed after the first case handed its page on
- **THEN** the record of the first case is not clean

### Requirement: A failed case is put back before the next one starts
After a failed case the tool MUST put back what it changed and start the next case fresh. When something cannot be put back, the
remaining cases MUST NOT run and MUST be recorded as not run.

#### Scenario: Failure in the middle
- **WHEN** the second of three cases fails while sharing on a phone is off
- **THEN** sharing is on again before the third starts, and the third runs with a new page

#### Scenario: Cannot be put back
- **WHEN** the change of a failed case cannot be undone
- **THEN** the session ends, names what is left, and records the remaining cases as not run

### Requirement: Expiry cases have a short variant
Each case that waits for the expiry of a code SHALL have a second case that uses the shorter lifetime of a debug build and keeps the
checks. The case with the real lifetime MUST stay unchanged and MUST stay in the full set. The tool MUST put the real lifetime back
when the case ends. A record of a short run MUST NOT pass the check of the real one.

#### Scenario: Short run
- **WHEN** the short variant of the locked-phone case runs
- **THEN** it ends in under 3 minutes and shows that nothing is shared while locked, that the code arrives after the unlock and that it is gone after its expiry

#### Scenario: App without the switch
- **WHEN** the installed app does not know the shorter lifetime
- **THEN** the case fails at that step and says so

#### Scenario: Judged as the real run
- **WHEN** the record of a short run is given to the timing check without its options
- **THEN** the check fails

### Requirement: A rehearsal depends only on what its case uses
A change of a file or setting that the case does not use MUST NOT end a rehearsal, and a change of one that it uses MUST end it. The
tool MUST NOT keep a rehearsal that used a file which is not counted as used.

#### Scenario: Unused file changed
- **WHEN** the tool's documentation, the step of another case or a script of the other platform was changed after the rehearsal
- **THEN** the run may start

#### Scenario: Used file changed
- **WHEN** a step or a script that the case uses was changed after the rehearsal
- **THEN** the tool refuses the run

#### Scenario: Use that was not counted
- **WHEN** a rehearsal loads a step's file that is not in the list of used files
- **THEN** the rehearsal is not kept and the tool names the file

#### Scenario: Two rehearsals in one call
- **WHEN** two cases that use different steps are rehearsed in one call after a killed run was put back
- **THEN** both rehearsals are kept

## MODIFIED Requirements

### Requirement: Long run needs a passed rehearsal
The tool MUST refuse a run with real devices whose fixed waits add up to 60 s or more, unless a rehearsal of the same case, computer, tap
setting and installed builds passed with the same steps, scripts and settings that the case uses. With real devices a case with a `pause` step MUST need one too. It MUST name the command that rehearses, and MUST NOT offer a way around it.

#### Scenario: No rehearsal
- **WHEN** a case with 30 minutes of fixed waits is started without a rehearsal
- **THEN** the tool refuses it before the first step

#### Scenario: Case changed after the rehearsal
- **WHEN** a step was changed after the rehearsal passed
- **THEN** the tool refuses the run

#### Scenario: App updated after the rehearsal
- **WHEN** the debug app on a phone was updated after the rehearsal
- **THEN** the tool refuses the run

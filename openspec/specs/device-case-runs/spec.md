# device-case-runs Specification

## Purpose

This capability defines how the device matrix tool runs its committed cases on real phones and computers: outside actions as steps, waits for observed states, a rehearsal before a long run, one run at a time on a device, and changes that are put back.

## Requirements

### Requirement: Device drivers are part of the device matrix tool
The device matrix tool SHALL do the actions outside the browser as steps of a case: on a phone, on the computer that runs
Chrome, and in the extension's page. The cases SHALL be committed beside the tool, with documentation of every step and
action. A driver MUST be committed only when it ran on a real device. Case files with the earlier steps, `pause` included,
MUST still run.

#### Scenario: Action during a case
- **WHEN** a case has a step that turns sharing off on phone A
- **THEN** the tool does it without a second program and without a person

#### Scenario: Earlier case file
- **WHEN** a case file of an earlier evidence folder is run
- **THEN** its steps have the meaning they had

### Requirement: Private data stays outside the repository
Serials, addresses, folders and extension ids SHALL come from a configuration file outside the repository. The tool MUST
refuse one that lies inside a work tree of the repository. The tool MUST treat its values and every code it makes as
secrets of the run, and MUST NOT print or store them. A test MUST fail when a tracked file of the tool holds a personal path, an
address, a serial or a code.

#### Scenario: Configuration inside the repository
- **WHEN** the configuration file lies in the work tree
- **THEN** the tool refuses to run and says why

#### Scenario: Serial in the tool's folder
- **WHEN** a file with a device serial is added to the tool's folder
- **THEN** the test fails and names the file

### Requirement: Case is checked before a device is touched
Before a run or a rehearsal the tool MUST check the whole case: step names, action names, fields, the platform and the reasons of
fixed waits. It MUST report all problems together and MUST NOT touch a device when there is one.

#### Scenario: Misspelled action
- **WHEN** the ninth step names an action that does not exist
- **THEN** the tool names the step and the action and no device was touched

### Requirement: Cases wait for the observed state
A case SHALL wait for the state it needs, with a bounded timeout, and MUST fail with the name of the state when it does not
come. A code MUST count as arrived only when the page shows exactly that code. A fixed wait MUST state its reason and MUST be
a delay that the case tests or a window that shows that something does not happen.

#### Scenario: Phone connects early
- **WHEN** both phones are connected after 6 s
- **THEN** the case goes on at once

#### Scenario: Message without the code
- **WHEN** a message arrives on the port but the page does not show the posted code
- **THEN** the wait for the code goes on

#### Scenario: Code that must not arrive
- **WHEN** a case posts a code while the phone is locked or not connected
- **THEN** the case can check that the page does not show it, and later that it does

#### Scenario: State does not come
- **WHEN** a phone does not connect within the timeout
- **THEN** the run fails and names the awaited state and the step

#### Scenario: Fixed wait without a reason
- **WHEN** a case has a fixed wait without a reason
- **THEN** the check of the case reports it

#### Scenario: Message during a quiet window
- **WHEN** a `connect` is posted in a window that must stay without one
- **THEN** the run fails at that moment and is not clean

### Requirement: Converted cases keep their checks
A converted case MUST keep every browser step, control, awaited event, picture and outside action of the earlier case in its
order. It MUST keep
every wait after the first disturbance at least as long, unless a table in the test names the state that replaces it and the
reason. A case that records the times of an ending MUST observe the hosts and the phones until the hosts have exited and the
links have ended.

#### Scenario: Host that exits after the last step
- **WHEN** the host of the new port exits only when the page is closed after the last step
- **THEN** the record holds that exit too, and a run without it is not clean

#### Scenario: Shortened window
- **WHEN** a converted case waits 20 s after an ending where the earlier case waited 30 s
- **THEN** the comparison test fails

#### Scenario: Lost outside action
- **WHEN** a converted case no longer ends the host where the earlier case did
- **THEN** the comparison test fails and names the action

#### Scenario: Lost event
- **WHEN** a converted case no longer awaits an event of the earlier case
- **THEN** the comparison test fails and names the event

### Requirement: Rehearsal goes through every step without the long waits
A rehearsal SHALL do every step of a case with its real selectors and commands and SHALL shorten only the fixed waits. It MUST stop at the
first step that fails and name the step and what was not found. A step whose result only the skipped time can bring MUST
be marked in the case, MUST still read its state, and MUST be listed as not judged. A rehearsal MUST NOT write a judgement and
MUST be marked as no evidence.

#### Scenario: Broken selector
- **WHEN** a click step late in a 30-minute case names a button that does not exist
- **THEN** the rehearsal fails at that step within about 2 minutes and names it

#### Scenario: Passed rehearsal
- **WHEN** every step of a rehearsal passed
- **THEN** its output says that it is no evidence, and there is no `judgement.json`

#### Scenario: Step that needs time
- **WHEN** a step waits for the expiry of a code and the wait before it was skipped
- **THEN** the rehearsal reads the state, does not judge it and lists the step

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

### Requirement: One run at a time holds a device
A run, a rehearsal and the test setup MUST hold every configured phone and the computer before the first step, and a second run that needs one of
them MUST fail at once and name its role, not its serial. A hold MUST end when the process ends in any way.

#### Scenario: Two runs
- **WHEN** a second session starts a case with a phone that a run holds
- **THEN** it fails before it touches a device

#### Scenario: Killed run
- **WHEN** the process of a run is killed
- **THEN** the next run can hold the same devices

### Requirement: Outside changes are put back
Whatever an outside action changed on a phone or a computer MUST be put back when the run or rehearsal ends, also after a failed step.
What a killed run left open MUST be put back by the next run before its first step.
A change that could not be put back MUST be named and MUST make the run not clean. The tool MUST NOT restart a phone or a
computer.

#### Scenario: Failure with the radio off
- **WHEN** a step fails while the computer's Bluetooth is off
- **THEN** the tool turns it on again before it ends

#### Scenario: Killed with the radio off
- **WHEN** a run was killed while the computer's Bluetooth was off and another run starts
- **THEN** the second run turns it on before it attaches to the browser and says so, also when it is refused afterwards

#### Scenario: Cannot be put back
- **WHEN** the host registration cannot be restored
- **THEN** the run is not clean and the output names what is left

### Requirement: Converted cases were compared on real devices
At least one connection-closing case MUST have run on real devices with the earlier driver and with the converted case, with the
same extension, host, app and phones. The record MUST show the same checks and verdict and both durations.

#### Scenario: Comparison record
- **WHEN** a reader opens the record
- **THEN** it shows the judgements, the link ends of both phones, the host exit and the duration of each run, and what differs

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

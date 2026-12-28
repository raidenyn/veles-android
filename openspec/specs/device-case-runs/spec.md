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
The tool MUST refuse a run with real devices whose fixed waits add up to 60 s or more, unless a rehearsal of the same case, tool,
configuration, computer, tap setting and installed builds passed. With real devices a case with a `pause` step MUST need one too. It MUST name the command that rehearses, and MUST NOT offer a way around it.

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

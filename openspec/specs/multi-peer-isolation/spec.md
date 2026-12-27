# multi-peer-isolation Specification

## Purpose

One phone with several computers and one computer with several phones work independently, with an explicit capacity limit.

## Requirements

### Requirement: One phone serves several computers independently
The phone MUST serve every connected and paired computer with its own trust record, session keys, record numbers, send
queue and connection. A record of one computer's session MUST NOT be accepted in the session of another. A computer that
is slow, fails, disconnects or is removed MUST NOT end, delay or change the session of another computer.

#### Scenario: Two computers receive one code
- **WHEN** a Windows and a macOS computer are connected and one code arrives on the phone
- **THEN** each computer receives it in a record of its own session, and each acknowledgement settles only its own delivery

#### Scenario: One computer stops answering
- **WHEN** one of two connected computers stops answering and a new code arrives
- **THEN** the other computer receives the code without waiting, and only the session of the silent computer ends

#### Scenario: One computer is removed
- **WHEN** the user removes one of two connected computers on the phone
- **THEN** that computer gets no further code, and the other one receives the next code on its existing connection

#### Scenario: A record in the wrong session
- **WHEN** a protected record of one computer arrives on the connection of another
- **THEN** it is refused, only the session that received it ends, and the other session continues

### Requirement: One connector serves several phones independently
The connector page MUST serve several phones over one bridge, each with its own pairing, session, record numbers, queue
and reconnect. A request that one phone does not answer, a lost connection, a removal and a refused pairing MUST affect
only that phone. The actions of the other phones, the search and the pairing MUST stay usable.

#### Scenario: A connect gets no answer
- **WHEN** one phone is connected and the connect to a second phone times out
- **THEN** the row of the second phone shows the failure, and the first phone can still be refreshed, disconnected and receive codes

#### Scenario: A send gets no answer
- **WHEN** a send to one of two connected phones gets no answer, no pull is waiting, and the bridge ends that connection
- **THEN** only the connection of that phone ends and is made again, and a code from the other phone still arrives

#### Scenario: A disconnect fails
- **WHEN** the bridge does not confirm the disconnect of one phone
- **THEN** the row of that phone shows it and offers Disconnect again, and the other phones keep their actions

#### Scenario: One phone is removed
- **WHEN** the user removes one of two connected phones on the page
- **THEN** its connection and codes are removed, and the other phone stays connected with its codes

### Requirement: The source of a code is unambiguous
The connector page MUST attribute every code to the phone whose authenticated session delivered it, and never to a
Bluetooth name, an address or the order of connections. Two phones with the same name MUST be told apart.

#### Scenario: Two phones send codes at the same time
- **WHEN** two connected phones each send a code
- **THEN** each code is listed under the phone that sent it

#### Scenario: Two phones with one name
- **WHEN** two connected phones have the same name and each sends a code
- **THEN** each code shows the name with the fingerprint of its phone

### Requirement: Capacity limits are explicit and safe
The phone MUST refuse a ninth connected device during its setup and MUST keep the eight connected ones unchanged. A slot
MUST be free again when a connection ends. The connector page MUST report a connection that its own or the bridge's
limit refuses as a failure of that phone. A refusal for capacity MUST NOT remove a trust record.

#### Scenario: Ninth device
- **WHEN** eight devices are connected to the phone and a ninth connects
- **THEN** the ninth is disconnected, and the eight continue to exchange records on their existing connections

#### Scenario: A slot becomes free
- **WHEN** one of the eight devices disconnects and the ninth connects again
- **THEN** the ninth is admitted

#### Scenario: The bridge has no room
- **WHEN** the bridge refuses a connect because of its limit
- **THEN** the row of that phone says that there is no room, no search starts by itself, and its saved address stays

### Requirement: Limits and best-effort use are documented
The documentation MUST list the supported topologies and the capacity limits with their effects. It MUST say that several
Chrome profiles on one Bluetooth adapter are best effort, what can go wrong, and what to do instead.

#### Scenario: Two profiles on one computer
- **WHEN** a user reads how to use two Chrome profiles with one phone
- **THEN** the document says that the profiles can disturb each other's connection and that one profile at a time is supported

### Requirement: Evidence tools stay out of releases
Debug builds MAY record size, SHA-256 and time of protected records for each connection and MAY occupy connection slots.
These tools MUST be off until they are started, MUST be bounded, MUST NOT record record content, addresses, installation
ids or codes, and MUST be absent from release builds of the app and the extension.

#### Scenario: Release build
- **WHEN** the release guards check the release app and the production extension
- **THEN** they find none of the evidence tools

#### Scenario: Recording is full
- **WHEN** more records pass than the recording can hold
- **THEN** the recording is marked as truncated, and the comparison of both ends fails

### Requirement: Waiting pairing messages are bounded
The extension MUST hold at most 16 unfinished messages of one pairing connection, the running one included. One more MUST end
that pairing as a lost link and MUST NOT affect another phone.

#### Scenario: A phone floods the pairing
- **WHEN** a 17th message arrives while 16 messages of that pairing are unfinished
- **THEN** that pairing ends, its keys are erased, and the session of another phone goes on

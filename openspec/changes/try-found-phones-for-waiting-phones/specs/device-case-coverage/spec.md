## MODIFIED Requirements

### Requirement: Replay tests use recorded runs
A test that replays a recorded run SHALL name the record in the repository and take the order, the delays, the errors and the link ends from it. It MUST NOT contain a message, code or key of a real phone. A request of the page that the record does not answer MUST fail the test, unless the test says that the request stays open or names the recorded request of the same run whose answer it gets.

#### Scenario: The page asks more than was recorded
- **WHEN** the page posts one more connect to an address than the record has answers for
- **THEN** the test fails and names the record and the request

#### Scenario: The page asks later than in the record
- **WHEN** the page posts a request at another time than in the record
- **THEN** the answer comes after the recorded delay, counted from the request

#### Scenario: The page now asks what the recorded page did not
- **WHEN** the page posts a request that the record does not answer, and the test names a recorded request for it
- **THEN** the page gets that request's next recorded answer after its recorded delay

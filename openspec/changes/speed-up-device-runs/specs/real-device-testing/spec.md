## ADDED Requirements

### Requirement: Device rule points to the owner-input page
The body of the hook-delivered device rule SHALL point to `docs/device-runs.md` for what a run with real devices needs from
the owner, so that planning reads it before it asks. The body MUST still name no tool and no command.

#### Scenario: Planning meets the owner-input page
- **WHEN** a planning skill delivers the rule
- **THEN** the delivered text names `docs/device-runs.md`

## MODIFIED Requirements

### Requirement: Wrapper lifecycle
A change that removes or renames a capability SHALL delete or rename its wrapper and navigation entry in the
same change. A newly archived capability MAY lack a wrapper until a later change adds it; a change that archives
a capability SHOULD add its wrapper in the same pull request, after the archive creates the spec.

#### Scenario: Newly archived capability
- **WHEN** an archive adds a capability folder that has no wrapper yet
- **THEN** the site guard reports a warning naming the capability, and the docs check still passes

#### Scenario: Removed capability
- **WHEN** a capability folder is removed but its wrapper remains
- **THEN** the site guard reports an error naming the wrapper's missing import

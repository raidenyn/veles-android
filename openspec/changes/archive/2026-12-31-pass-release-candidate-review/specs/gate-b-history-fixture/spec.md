## MODIFIED Requirements

### Requirement: Fixture is debug-only
Every fixture class, action string and wake-lock tag, and any debug-only exact-alarm permission, MUST exist only in the debug source set and manifest. The `WAKE_LOCK` permission is declared in the debug manifest; it is not a release-guard string, and the release permission check rejects it in the release manifest. New strings outside the existing forbidden prefixes MUST be added to `releaseHookForbidden` and `ReleaseGuardStringsTest` together, and the release guard MUST fail if any appears in the R8 output.

#### Scenario: Release APK guard
- **WHEN** the release guard inspects the minified APK
- **THEN** no fixture class, action string, wake-lock tag or debug-only exact-alarm permission is present

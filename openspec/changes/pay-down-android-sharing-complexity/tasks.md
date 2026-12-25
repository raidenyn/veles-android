## 1. Pin the behaviour

- [ ] 1.1 Add four characterization tests to `SharingGattServerTest.kt`; they pass on the code before the split

## 2. Split

- [ ] 2.1 Split the four callbacks of `SharingGattServer`; each function scores 15 or less, the sharing tests pass and the four baseline entries are gone
- [ ] 2.2 Split `GattTransport.receive` and `SessionHost.handleStep`; each function scores 15 or less, the sharing tests pass and the two baseline entries are gone

## 3. Prove

- [ ] 3.1 Run the full complexity check, the Android unit tests, the style checks and the release guard; all pass
- [ ] 3.2 Run the sharing flow on a real phone with Chrome on Windows and record the results for the pull request

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

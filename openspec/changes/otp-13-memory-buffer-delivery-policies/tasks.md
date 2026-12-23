## 1. Delivery domain

- [ ] 1.1 Add the event model and admission bounds; unit tests prove every bound, the extreme amount and the redacted text form
- [ ] 1.2 Add the five-event, ten-minute buffer; unit tests with an injected clock prove eviction, duplicates, the expiry boundary and stable ids
- [ ] 1.3 Add the three policies, the Android phone-state source and the stored setting; tests prove the policy table, the lock and display readings and the safe default, and the release build keeps the settings fields
- [ ] 1.4 Add the coordinator; virtual-time tests prove the transfer check, the lifecycle and the purge without a request

## 2. Integration

- [ ] 2.1 Bind the coordinator to the sharing on/off state at process start; tests prove ordered calls, clear on disable and no clear on a repeated enable
- [ ] 2.2 Feed matched OTPs to the coordinator after the local handler; tests prove order, failure isolation and the unchanged handling result
- [ ] 2.3 Add the debug-only status and policy commands; tests prove their output has no OTP content, and the release guard passes

## 3. Documentation

- [ ] 3.1 Update `docs/android.md` and record the Gate B waiver in the RFC; the docs checks pass

Not a task here: the two capability pages under `docs/dev/specs/` and their `docs.json` entries are added right after the archive step, on the same branch, because the site check rejects a page whose main spec does not exist yet. `plan.md` has the exact content.

## 4. Verification

- [ ] 4.1 Run the affected-node checks and the release guard; all pass
- [ ] 4.2 Run the device scenarios on a real phone (policies, unlock before expiry, expiry, disable, Bluetooth off, process death, reboot, the settings file in a minified build, log and storage scan) and record the results for the pull request

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

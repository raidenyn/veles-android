## 1. Release rule

- [x] 1.1 `LinkLedger` in `macos_link.rs` records ended links by design D1, and `release` accepts them by D3. Shown by tests on Linux: a report before or during the release releases the link; a report of another phone or of an earlier link does not, and nothing is announced. (evidence: `cargo test --locked --test macos_link`, 35 passed, at a600a95)

## 2. macOS adapter

- [ ] 2.1 The vendored `bluest` has the observers of design D2 with full provenance, and `macos.rs` uses them by D4. The provenance checks pass, and the host passes clippy with `-D warnings` and its tests on the Mac.

## 3. Proof on devices

- [ ] 3.1 On the Mac with a phone and the real host: after the phone ends the link during the subscription, the next `connect` on the same host process succeeds, in two runs, and the host exits with 0.
- [ ] 3.2 The same with a phone that ends the link during characteristic discovery: the next `connect` is not answered `already_connected`, and the host exits with 0.
- [ ] 3.3 In Chrome with the unmodified extension and the Veles app: after sharing is turned off and on on a connected phone, the phone is connected again without a click on the same host process, and no `connect` is answered `already_connected`.
- [ ] 3.4 The evidence is in `docs/evidence/otp-259-drop-in-setup/`, holds no private data, and the devices are in their earlier state.

## 4. Documentation and gate

- [ ] 4.1 The module texts, `VELES-PATCH.md` and the host README describe the recorded reports.
- [ ] 4.2 The verify gate passes at `task-end` for the commit that is pushed.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

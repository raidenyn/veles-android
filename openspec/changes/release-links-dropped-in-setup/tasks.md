## 1. Release rule

- [x] 1.1 `LinkLedger` in `macos_link.rs` records ended links by design D1, and `release` accepts them by D3. Shown by tests on Linux: a report before or during the release releases the link; a report of another phone or of an earlier link does not, and nothing is announced. (evidence: `cargo test --locked --test macos_link`, 35 passed, at a600a95)

## 2. macOS adapter

- [x] 2.1 The vendored `bluest` has the observers of design D2 with full provenance, and `macos.rs` uses them by D4. The provenance checks pass, and the host passes clippy with `-D warnings` and its tests on the Mac. (evidence: vendored-patch checks and, on the Mac, clippy `-D warnings` and `cargo test --no-fail-fast`, all passed, at 138b64f)

## 3. Proof on devices

- [x] 3.1 On the Mac with a phone and the real host: after the phone ends the link during the subscription, the next `connect` on the same host process succeeds, in two runs, and the host exits with 0. (evidence: `after/sub1.log`, `after/sub2.log`, host built at 138b64f)
- [x] 3.2 The same with a phone that ends the link during characteristic discovery: the next `connect` is not answered `already_connected`, and the host exits with 0. (evidence: `after/crash1.log`, host built at 138b64f)
- [x] 3.3 In Chrome with the unmodified extension and the Veles app: after sharing is turned off and on on a connected phone, the phone is connected again without a click on the same host process, and no `connect` is answered `already_connected`. (evidence: `after/chrome/`, tool verdict clean, one port, at 138b64f)
- [x] 3.4 The evidence is in `docs/evidence/otp-259-drop-in-setup/`, holds no private data, and the devices are in their earlier state. (evidence: `sha256sum -c SHA256SUMS`, identifier search, phone and Mac restored)

## 4. Documentation and gate

- [x] 4.1 The module texts, `VELES-PATCH.md` and the host README describe the recorded reports. (evidence: diff review of the three texts at 138b64f)
- [x] 4.2 The verify gate passes at `task-end` for the commit that is pushed. (evidence: `verify-gate run task-end` passed at 392fdda)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

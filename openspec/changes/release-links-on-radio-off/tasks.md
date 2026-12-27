## 1. Release rule

- [x] 1.1 `PowerLedger` and `ConnectMark` in `macos_link.rs`: a loss after the mark is ready at once and wakes a waiter, a loss before the mark never counts, an unset mark never becomes ready, and a dropped waiter leaves nothing behind. Shown by tests on Linux. (evidence: cargo test --test macos_link at 1fac44b)
- [x] 1.2 `release` accepts the power loss by design D3, and `held_kind` follows the table of D4. Shown by tests on Linux: an established link and a pending connect of a central that powers off are released; a link without a completion is not, and its gate announces nothing. (evidence: cargo test --locked at 66459bc)

## 2. macOS adapter

- [x] 2.1 The vendored `bluest` has the two hooks of design D2 with full provenance; `verify/check-vendored-patches.mjs`, its tests and `test_build_contract.py` pass. (evidence: vendored-patches tests, check-vendored-patches, test_build_contract at 71f47f6)
- [x] 2.2 `macos.rs` uses the ledger, the mark and `held_kind`. The host builds, passes clippy with `-D warnings` and passes its tests on the Mac. (evidence: cargo fmt, clippy -D warnings and test on the Mac, bridgeHostLint/Test on Linux at 0d1b28b)

## 3. Proof on devices

- [x] 3.1 On the Mac with two phones: with two links, radio off and on brings both phones back without a click on the same host process, in two runs. (evidence: docs/evidence/otp-257-radio-off/, host at 0d1b28b)
- [x] 3.2 The same with a pairing search open, in two runs. (evidence: docs/evidence/otp-257-radio-off/, host at 0d1b28b)
- [x] 3.3 The evidence is stored under `docs/evidence/otp-257-radio-off/`, holds no private data, and the devices are in their earlier state. (evidence: docs/evidence/otp-257-radio-off/, host at 0d1b28b)

## 4. Documentation and follow-up

- [x] 4.1 `docs/otp-07-connector.md`, `docs/reproducible-builds.md`, the module texts and the host README describe the new rule and what was measured. (evidence: at the commit "docs(native-host): describe the release rule at a radio power-off")
- [x] 4.2 The issue for a link that the phone ends during discovery is filed, or the pull request says why it is no defect. (evidence: #259)
- [x] 4.3 The verify gate passes at `task-end` for the commit that is pushed. (evidence: verify gate task-end passed; run again before the push)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

## 1. Pin the behaviour

- [x] 1.1 Add five characterization tests to `api_tests.rs`; they pass on the code before the split (evidence: cargo test --features conformance 18+8 pass, cargo fmt at 259b1af)

## 2. Split

- [x] 2.1 Split `Registry.dispatch_at`; each function scores 15 or less, the Rust tests pass with and without the `conformance` feature and the baseline entry is gone (evidence: cargo test 15+8 and 18+8 with conformance, clippy, fmt, complexity check --full at fd6d46c)
- [x] 2.2 Split the two listed test functions; the same number of tests passes and the two baseline entries are gone (evidence: cargo test 15+8 and 18+8 with conformance, clippy, fmt, complexity check --full at d802b92)

## 3. Prove

- [x] 3.1 Run the full complexity check, the Rust checks, the WASM boundary and vector tests and the Kotlin loopback; all pass (evidence: rustFormat rustLint rustTest rustWasmConformanceTest, sessionLoopbackCheck 34/34, npm test 1489 passed, testDebugUnitTest, complexity check --full at 7709f70)
- [x] 3.2 Run the JNI tests and vectors on an Android emulator and the pairing flow between a real phone and Chrome on Windows, and record the results for the pull request (evidence: device-run.md, JNI OK (6 tests) with expiry, five phone and Chrome scenarios pass at b32ab07)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.

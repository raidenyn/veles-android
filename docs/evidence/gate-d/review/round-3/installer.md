# Gate D round 3: installer and supply chain

Reviewed `66294bb712b7d42d66365f6d931e15d37caefc3a` against `ebc45f5602e8cf626f18e34613cacf34657e6a4a`.

## Round 2 findings and earlier open items

| Finding | Verdict | Evidence |
|---|---|---|
| INST-05, also the round 2 macOS ancestor finding | fixed | The walk opens each directory below home with `O_NOFOLLOW` and keeps the final descriptor for the manifest read, rename and unlink (`native-bridge/installer/src/platform/native/registration_folder.rs:97–149,152–215`). All three `a_folder_exchanged_after_the_check_is_not_*` tests passed on Linux. They cover ancestor replacement, including that the original directory can still be used if moved. |
| Cargo modules outside the archive comparison | fixed | `verify/check-cargo-build-scripts.mjs:110–148` checks the exact file set and bytes of the unpacked registry crate, apart from Cargo's top-level marker. The `verify/test/install-scripts.test.mjs` tests for changed and missing modules, extra files, links and a matching tree passed. |
| Missing Windows registry pointer reported as usable | fixed | `native-bridge/installer/src/transaction.rs:412–423` requires both live halves to be owned. `a_missing_pointer_is_never_reported_as_a_usable_installation` passed for failed repair and clean recovery. |

No other installer issue was still open after round 2.

## New finding

- **Medium — macOS registration mutations lost the leaf identity check.** `native-bridge/installer/src/platform/native/registration_folder.rs:174–215,228–231` and `native-bridge/installer/src/platform/native.rs:600–613`. The held directory fixes the ancestor problem, but publication checks bytes on a staging descriptor and then renames by name with no check that the name still denotes that file. After a concurrent replacement in the same folder, it can publish a different entry, or on an error delete a staging replacement it did not create. Similarly, removal compares the expected manifest but unlinks the name without checking it still denotes the examined file. The former path kept staging identity through publication and cleanup and revalidated the removal leaf before unlinking (`native-bridge/installer/src/platform/native.rs:332–379`; `native-bridge/installer/src/platform/macos.rs:2352–2395`). Keep the descriptor-relative walk and restore leaf identity checks immediately before mutating names. Static finding; the new ancestor tests do not cover leaf changes.

## Tool lock and verification limits

- The MSVC change updates all three values consumed by `native-bridge/installer/scripts/tool_observation.py:133`, matching the scope of the owner's recorded approval. The 25 offline tool-policy and observation tests passed. The pin's match to the actual Windows image and the separate-runner byte comparison were not independently verified; the tracked `D.rebuild` row is still `NOT RUN`.
- The install-script and vendored-patch Node suites passed (35 tests), including the updated vendored `bluest` provenance. The four targeted portable installer tests passed. This review did not run the full live supply-chain pipeline, native Windows or macOS verification at this head, hosted builds, signing/notarization, Chrome, or the physical matrix. Other product surfaces were outside this assignment.

Verdict: 0 critical, 0 high, 1 medium, 0 low

## Why

Seventeen functions of the supply-chain verifier score above the repository's cognitive complexity limit of 15, up to 68. They decide whether a dependency, an install script, an SBOM or a release workflow is accepted. A missed branch there lets something unreviewed into a release without any sign. While they stay on the baseline list, they are hard to review and to change safely. This change pays that part of the list down.

## What Changes

- Split these functions within their files in `verify/`, with no behaviour change:

| File | Functions (score today) |
|---|---|
| `check-cargo-build-scripts.mjs` | `main` 20, `verifyCargoBuildScripts` 19 |
| `check-npm-install-scripts.mjs` | `verifyNpmInstallScripts` 18 |
| `check-remote-code.mjs` | `codeWithoutStringsAndComments` 25, `codeWithoutComments` 23, `scanRemoteCode` 20 |
| `check-vendored-patches.mjs` | `verifyVendoredPatches` 23, `verifyTreeManifest` 22 |
| `lib/checksum-manifest.mjs` | `parseStandardManifest` 16 |
| `verify-sboms.mjs` | `validateSboms` 44, `selectShippedCargoComponents` 17 and its callback 19, `cargoDevOnlyPackages` 16 |
| `test/workflow-contracts.test.mjs` | `assertPublishReleaseCaller` 68, `flowValues` 60, `callerJobKeys` 22, `assertReleaseBuildCaller` 16 |

- Remove the 17 entries from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: six scripts and one test file of `verify/`. None of them ships.
- Tooling data: `verify/complexity/baseline.tsv`.
- No change of a command, a report, an exit code, a policy file or a dependency.

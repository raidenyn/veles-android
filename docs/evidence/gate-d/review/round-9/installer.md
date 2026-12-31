# Gate D round 9 — installer and supply chain

Reviewed commit `2b61f22b700e741619562a841ca3438e9243f72e` against its parent `c5e49ed8659b699512616cd1d8d5ea72906320cd` (`c5e49ed8`), limited to that commit's changes.

## Round 8 findings

- **Fixed — Medium, D.abi accepted mislabeled ELF architecture.** `verify/lib/apk-native.mjs:66–78` exposes the ELF class and `e_machine`. `verify/check-release-apk.mjs:9–11,38–47` compares both against the ABI folder for every library. The regression fixture rejects x86-64 machine IDs under the ARM paths, including the same-class arm64 case.
- **Fixed — Medium, unresolved transitive edges were omitted from the Android SBOM.** `android/app/build.gradle.kts:464–469` inspects all graph edges for `UnresolvedDependencyResult` and fails with the attempted coordinates before collecting modules or writing the BOM.
- **Fixed — Medium, POM parsing permitted external DTD resolution.** `android/app/build.gradle.kts:426–431` enables `disallow-doctype-decl` before creating the parser. A DOCTYPE is rejected before entities can be resolved.
- **Fixed — Low, the network scan missed ordinary `socket2` IP-domain use.** `verify/check-network.mjs:20–28` now recognizes direct IPv4, IPv6, and address-derived domain selection. `verify/test/network.test.mjs` includes an IPv4 construction fixture. This meets the accidental-change scope of the source-pattern check.

## New findings

None in the installer and supply-chain changes. The matrix's browser evidence is reviewed in `round9-privacy.md`.

Verification: 126 offline Node tests passed across the Android licence, network, release APK, and workflow-contract suites. The APK checker accepted the nine libraries in the existing unsigned APK, and the Android licence checker accepted the existing SBOM. The new Gradle assertions in the Node suite check source text; Gradle dependency resolution and POM parsing were reviewed statically. No APK or SBOM regeneration, hosted CI execution, signing, notarization, or installer platform execution was reviewed.

Verdict: 0 critical, 0 high, 0 medium, 0 low

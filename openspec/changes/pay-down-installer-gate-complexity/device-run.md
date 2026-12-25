# MacBook run

No signing identity, no keychain, no credential, no notarization, no change of a setting, nothing installed. The only
signing command was the ad-hoc `codesign --force --sign -`, which uses no key. macOS 26.5.2 (arm64), on 2026-12-25.

Compared: `native-bridge/installer` of the merge base `89c6587` and of this branch at `85420f0`, each taken with
`git archive`. The copies and the temporary folder on the MacBook were removed after the run.

The MacBook has no Python 3.12 or later (`/usr/bin/python3` 3.9.6, Homebrew `python3` 3.11.6). So the signed files were
made on the MacBook, printed as text, rebuilt on Linux (each SHA-256 equals the MacBook's) and compared on Linux with
Python 3.14.4.

## Signed files

| File | Made from | SHA-256 |
| --- | --- | --- |
| `fixture` | copy of `veles-fixture-arm64.macho`, which already carries a signature | `6d591f7022a0be04059d691c7935ec3bac3327b55d8fb1895eba62277c5f78a5` |
| `fixture-signed` | the same copy after `codesign --force --sign -` | `56de5aaf03cbdf5328591d33fbb6d5f0815d73200685273c1b0d2e536eb6dd0e` |
| `true` | copy of `/usr/bin/true`, signed by Apple | `a73efca930c2adb1f52eef0d1d3b17d375ee40290fc796653c91c33abf381938` |

## `correspondence.py --kind macho`

| Unsigned, signed | Exit code, both | Report SHA-256, both (identical bytes) |
| --- | --- | --- |
| `fixture`, `fixture-signed` | 1 (`macho-adhoc-signature`: an ad-hoc signature is not an accepted output) | `3be9b2362d4ae90be15ef863e8dfd25382edbea424b74348ba2286e316b2817a` |
| `true`, `true` | 0 | `ab091a767658a4692ac5ee0e40d0e68ddb26ee3299c436ed36fb16b49982174c` |

## NOT RUN

- The suites `test_correspondence.py` and `test_release_gate.py` on macOS: no Python 3.12 or later there.
- A Developer ID signature and an Authenticode signature: they need the signing identities.
- Notarization, `makensis` and the release workflow.

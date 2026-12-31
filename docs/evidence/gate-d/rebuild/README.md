# Comparison of two builds of the installer inputs

Run <https://github.com/raidenyn/veles-android/actions/runs/52831952524> of `compare-installer-builds`, 2026-12-30, from
commit `81275d30d793b1e39b3dbd63ab47536d02621713`, approved by the owner. Each platform was built twice, on separate
runners, the second time without the Gradle cache. `windows.json` and `macos.json` are the reports of the run: both say
`PASS` with no difference and the same hash of the inputs on both sides.

Not shown: signed packages, and the rebuild report of a release.

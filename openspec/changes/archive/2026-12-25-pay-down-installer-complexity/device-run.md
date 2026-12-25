# Installer device run

Date: 2026-12-25. Commit under test: `65fe4ea` (the tree of the split code; later commits change only this change folder). Fixture channel. The engine of each assembled debug package was started as `<engine> <operation>`, and Chrome ran headless with a new profile and an unpacked test extension. The extension id was set in throwaway clones only.

| | Windows | macOS |
|---|---|---|
| OS | 10.0.26300 | 26.5.2 |
| Chrome | 159.0.8154.113 | 159.0.8154.113 |
| Engine A (0.1.0) SHA-256 | `a6a14fdaf716bce7d28eb05815ed4b6f5de0c2714ff9be2a605f7a2972bfce72` | `9b92098b9e9c86cd7bb58c0a3382530cf80c537598e9a097ec2db8077c0ec9c9` |
| Engine B (0.1.1) SHA-256 | `7296c5347b4564682b8373ac99282fbdc3710824566310b43258c8bf57b480f1` | `24e0c4f62c38ba8494592b717b16ecd1a4cb97575cabb505dab19ccd8b6b6557` |

## Results

| Scenario | Windows | macOS |
|---|---|---|
| `inspect`, nothing installed | `absent`, exit 0 | `absent`, exit 0 |
| `install` A, then `inspect` | `installed`, exit 0 | `installed`, exit 0 |
| Connect from Chrome | `ready`, 0.1.0 | `ready`, 0.1.0 |
| `uninstall` while Chrome holds the host | `cleanup-pending`, exit 1 after 10.4 s; the host still answers | `cleanup-pending`, exit 1 after 12.1 s; the host still answers |
| Maintenance engine overwritten | `damaged`, then `repaired`; old SHA-256; Chrome connects | the same |
| `install` B | exit 0; 0.1.1; the files of A are still under `versions` | the same |
| `rollback` | `no-rollback`, exit 1; B still answers | the same |
| `uninstall` with `note.txt` | `uninstalled`, `leftover-files`; the note is intact | the same |
| `install` A, `uninstall` with the installed engine | `cleanup-pending`, exit 1; the engine of package A then finishes, `uninstalled` | `uninstalled`, exit 0 |

All checks passed on both machines.

On Windows the installed engine cannot finish its own removal in this debug build: it reports `cleanup-pending` and leaves the engine, its copy under `versions` and the state files. This step was repeated with a second debug build of this commit and one of the base commit `fadadf0`, side by side. Both ended the same way, with the same kinds of files left 30 s later, and the engine of the package then finished. So the run shows no difference, and it does not show a successful run of the cleanup helper on Windows; the `native_windows` tests of Task 5 cover the helper.

## The first macOS attempts

`install` A ended with `inspection-denied` and left a pending journal. A debug build of the base commit `fadadf0`, made the same way, did the same, so this change does not cause it. The process table of the Mac held processes without a readable image path: two browser helpers whose binary an app update had removed, and a dead child of the running Google Chrome. After the helpers were ended and Chrome was restarted, with the owner's agreement, every scenario passed. The fixture root that the failed attempts left was removed before each new attempt.

## Not run

An allowed rollback and a crash in the middle: a debug build offers neither. The crate's tests of Task 5 cover them on both machines.

## Afterwards

The fixture installation the Mac held before the run was put back: the same 14 files and the same host manifest, by SHA-256. The production host manifest of the Mac did not change. The PC had no installation before and has none now. The test profiles, the scheduled task and the run folders are removed.

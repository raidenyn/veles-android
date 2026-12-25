## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. The engine (`operations.rs`, `transaction.rs`)
runs install, repair, rollback and uninstall over a `Platform`, which `platform/windows.rs` and `platform/macos.rs`
implement. A journal makes each step recoverable after a crash. On uninstall a helper process outside the install folder
(`cleanup.rs`) removes what a running program cannot remove itself.

## Goals / Non-Goals

**Goals:**

- The 34 functions and every function split from them score 15 or less.
- The same observable behaviour: reports, failure codes, order of durable steps, what is deleted and what the tests assert.

**Non-Goals:**

- New files, new public items, or merging checks that only look alike.
- A run of the acceptance matrix, or a change to it.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Uninstall.** The order stays: durable intent, claims validated, registration ownership, quiescence, journal, coordinator and its residue, registration removed, quiescence again, files, coordinator, owned leaves absent, directories, last quiescence, private layout. A failure before the registration is removed leaves the installation usable. `finish_file_removal` takes the coordinator by value, so it is dropped there instead of at the end; nothing is left for that drop to remove.
- **Recovery.** `authenticate_for_completion` keeps the order and the codes of its policy checks: recorded history first, then the rollback policy of an uncommitted or a committed transaction.
- **Claims.** `retained_claim` checks the recorded digest before it reads the file. `replaced_preimage` and `retained_preimage` keep each preimage of a maintenance file tied to the release that wrote it.
- **Shared directories.** `payload_directories` replaces two equal copies in the install and the repair plan. It is the only new function that is not private (`pub(crate)`); `macos.rs` also uses the private `add_carrier_bytes` of its parent module.
- **Cleanup helper.** `run` calls `finish` once, for each result of the split steps. The checks keep their order: request, channel, own image, parent, root, entries. The opened root is closed before every completion; before, a deadline and a deferred entry reported first and closed after.
- **Parent state (macOS).** An interrupted poll still loops without the exit check.
- **Paths and trees.** The ancestors of a path are captured before its target. A link is refused before a directory is entered. The payload tree must match the inventory both ways: no missing and no extra entry.
- **Windows handles.** `require_private_ace` is `unsafe` and gets a pointer into the ACL; it runs only while the caller holds the ACL and the token buffer. `open_component` returns the handle to the caller, which still holds the parent while it opens the child.
- **macOS copy.** `copy_carrier_link`, `copy_carrier_directory` and `copy_carrier_file` keep the byte limit across the whole tree and apply modes where the loop did.
- **Tests.** Every case and assertion stays. `Exercised` proves that both sides of the commit were met.

## Risks / Trade-offs

- [A split loses a step in a crash window that is rarely met] → the crash tests stop before every platform call and recover; they run on Linux, Windows and macOS.
- [A split test checks less than before] → the review of Task 4 follows each assertion to its new place.
- [The debug installer cannot be built on a home machine] → `plan.md` names the pull request's debug build as the other way.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.

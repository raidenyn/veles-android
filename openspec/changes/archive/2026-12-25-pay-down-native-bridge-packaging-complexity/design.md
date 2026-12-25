## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `package.mjs` packs the Tauri output; for macOS,
`createTar` turns a sorted list of entries into a USTAR archive. `readTar` in `archive-reader.ts` reads it back in the tests.

## Goals / Non-Goals

**Goals:**

- The three functions and every function split from them score 15 or less.
- The same bytes in every archive, the same refusals, and the same assertions.

**Non-Goals:**

- `readZip`, the Windows archive, new files, and stricter checks of the tar format.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Order of `createTar`.** For each entry: read the data, split the path, then read the symlink target. So an entry with more than one fault is refused with the same error as before. The checksum is written last, over the finished header.
- **Path split.** The search starts at the longest prefix and takes the first split where the name has at most 100 bytes and the prefix at most 155. It stops when the name is too long. Lengths are UTF-8 bytes, not characters.
- **`readTar`.** A long-name entry (typeflag `L`) is not returned; its name goes to the next entry only.
- **Metadata test.** Every assertion keeps its value and its message.

## Risks / Trade-offs

- [One byte of the archive changes] → old and new code were compared on generated entries and on a whole package run; the plan repeats both on the final code.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.

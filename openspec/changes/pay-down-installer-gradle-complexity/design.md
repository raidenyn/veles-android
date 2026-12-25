## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `registerInstallerProducer` is called three times:
for the unsigned production tree, the fixture tree and the debug installer. For each slot (`a` and `b`, or only `a` for debug)
it registers twelve tasks, then one or two tasks that finish the producer.

## Goals / Non-Goals

**Goals:**

- Every function that comes out of the split scores 15 or less.
- The same tasks, with the same wiring, inputs, outputs, commands and environment.

**Non-Goals:**

- Removing duplicate code, other functions of `build.gradle.kts`, a move to another file, and any change of the producers.

## Decisions

The approach and the alternatives are in `brainstorm.md`. The structure:

- `registerInstallerProducer(...)` keeps its signature and only calls `InstallerProducer(...).register()`.
- `InstallerProducer` holds the values that all tasks share, and the functions for the config check, the Swift arguments, the symbols and the finishing task.
- Its inner class `InstallerSlot` holds the directories of one slot, and one function for each of the twelve tasks.

These rules keep the behaviour equal:

- **Order.** The config check is registered first, then slot by slot in the order of `InstallerSlot.register()`, then the symbols (debug only), then the finishing task.
- **Slots after each other.** The engine, the host and the embedded engine of a slot must run after the last check of the slot before it.
- **Last slot.** The symbol task reads the directories of the slot that was registered last.
- **Names inside a task.** Within a task block, a member of the task wins over a field of the class; a local variable used to win over both. So no field may have the name of a member that a task block uses.
- **Logger.** `generateDsymSymbols` is an extension of `Task`, so its warning still goes to the logger of the task.
- **Contract test.** It checks the text of the build file. The class comes after `registerInstallerProducer`, and `installerSwiftArguments` and `installerVersion` stay indented by four spaces, because the test looks for them there.

## Risks / Trade-offs

- [A task changes without a compile error, for example by a name that now means something else] → `patches/compare-graph.sh` compares old and new on three simulated systems; the plan repeats it on the final code.
- [The real tools behave differently from the simulation] → the comparison shows equal command lines, environments and inputs, so the tools get the same work. A real build is possible by a label on the pull request.
- [`master` changes the function first] → the patch does not apply; make the same split by hand by the structure above.

## Migration Plan

None. A revert of the commit is the rollback.

## Open Questions

None.

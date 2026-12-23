# Planning review inputs

The caller of a planning review supplies these inputs and slots.

## Inputs

The artifacts reviewed, the change's input (the task file when there is one), `brainstorm.md` and every artifact they depend on, directly or indirectly. The question: can the change be implemented correctly from these files alone in a fresh session, is the approach feasible on the evidence recorded, and do the artifacts respect the constraints recorded? A task that would determine the design is critical. The listing goes under "Decided without you" in the change's `brainstorm.md`; finalize copies it into the pull request.

## Writable files

For a review of one artifact: the files the step wrote (for `specs`, any file under `specs/`), `brainstorm.md` and any other artifact of the change a finding names. For a Batched or catch-up review: only the planning files under review (for the specs, any file under `specs/`) and `brainstorm.md`.

## Stop record

Write `Stopped: <reason> in <artifact>` under "Decided without you" in the change's `brainstorm.md`, with the stop list as one block directly before it, so that a list entry belongs to the `Stopped:` entry that follows it. For a Batched or catch-up review `<artifact>` is `batched review of <files>` or `catch-up review of <files>`; a reader takes `<artifact>` from the last ` in ` of the line. When a stop line or a result line is written, the [records reference](records.md) gives its grammar and the stop-list states. Once the owner appends `, cleared`, the stop check resolves the entry.

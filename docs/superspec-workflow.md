# Tracked work: intake, tracker.md and the ship flow

This page holds the procedure of tracked work: how a task is picked up, what `tracker.md` records, and what tracked
work adds to the ship flow. The steps of a change, its reviews and its way to the merge belong to the superspec schema
(`openspec instructions <step> --change <name>`), and `openspec/decision-policy.md` says when to decide, ask or stop.
Two rules send the agent here: `.agents/rules/repo-tracker-intake.md` cites *Next task*, *tracker.md* and *Tracked work
in the ship flow*, and `.agents/hooked-rules/repo-ship-flow.md` cites *Tracked work in the ship flow*. Read a cited
section before acting on the rule. This page names no model and no project: project, issue, field and option
identifiers are supplied by the user and kept out of every committed instruction file.

## Next task

These are the rules of tracked intake. The commands that carry them out are in the `github-project` skill
(`.agents/skills/github-project/SKILL.md`); the tool behind every board read and write is
`scripts/project_flow.py`, and the project setup is in `docs/github-project-setup.md`.

### When this applies

Work is **tracked** only when the user names a project URL, a view URL, an issue URL or an issue number as
the **source** of the work. A project mentioned as an example, as background or as something to build does not
make the work tracked. Without such a source nothing is tracked: there is no `tracker.md`, no claim and no
board or issue write, at intake or in the ship flow.

A project takes part only while it is **enabled**: the `PROJECT_URL` variable (repository-level, or in the environment named in `.github/project-flow.json`) of this
repository names it. `sync`, `next`, `start` and `followup` refuse any other project with the stop reason `not-enabled`,
and the agent never sets the variable itself. Every tracked command needs the `gh` token's `project` scope;
a missing scope is reported with the exact fix command (`gh auth refresh -s project`) and never worked
around.

### Statuses are derived

The Status of every item whose content is an issue is a function of facts on GitHub, never of its previous
Status. The first matching rule wins:

0. the issue is closed → Done;
1. the issue carries the blocked label → Blocked;
2. an open, **trusted** pull request that is **not a draft** closes the issue → In Review;
3. the issue has an assignee → In Progress;
4. every native "blocked by" issue is closed as completed, or there is none → Ready; otherwise → Backlog.

A closing pull request is trusted when its branch is in the issue's own repository or its author is an owner,
member or collaborator of the repository (with a deleted head repository, only the author counts). Anyone can
open a fork pull request whose body closes an issue, so an untrusted one moves no Status and gets no milestone;
`sync` reports it as `ignored untrusted PR <owner>/<repo>#<n>`. A blocker closed as not planned or as a
duplicate does not count as closed, and `sync` reports it for every open issue, whichever rule decides its
Status. Option names come from the role map in `.github/project-flow.json`.
`sync` makes the board match the derivation; the repository's `project-flow` workflow runs it on issue and pull
request events (in a public repository, from 2026-12-02, only where an Actions policy allows
`pull_request_target`; see `docs/github-project-setup.md`) and daily, and the agent runs it at intake, after
the claim and in the ship flow.

`sync` prints its writes (`write: …`, or `would write: …` with `--dry-run`), its reports, one line
`ready: <owner>/<repo>#<n> order=<value>` for **every** item that is Ready once its writes land — whoever made it
Ready, sorted by order value then number, `order=-` when the item has none — then its summary line, and
`rate-limit: cost=<n> remaining=<n>` (the GraphQL cost of its project read; `-` when unknown) as the last line
before any `stop:` line. The summary is `sync: complete` when nothing was unreadable, conflicting, skipped or
rejected, and otherwise `sync: partial (<n> unreadable, <m> conflicts, <k> skipped)`. A partial run still exits
0, but its `ready:` lines and the Statuses it leaves are not the whole picture. A rejected write prints
`failed write <ref>: <why>`; `sync` still attempts every other write and then stops with `write-failed`.

**Convergence.** GitHub Projects has no compare-and-set, so writes converge instead of excluding each other: a
stale Status written by any writer is undone by the next `sync`, because the facts it derives from are
unchanged. `next` never selects an assigned item, whatever its Status says, so a stale Ready cannot cause a
second pickup. Two sessions of the **same** account claiming one item at the same moment are not detected; each
session is started by the user.

Consequences for the agent:

- it writes no Status except through the claim (`start`);
- to mark work Blocked it adds the blocked label, and removing the label lets the Status be derived again;
- to release a claim it removes its own assignment;
- a pull request is a **draft** until the ship flow marks it ready for review, so the item stays In Progress until
  then.

### Selecting the task

For a pickup request without a named task, the task is the one `project_flow.py next` selects: it runs `sync`
first, then takes the Ready, unassigned, open issue with the **lowest order value** (the number field named in
the configuration). Views, view filters and card positions are never read, and the agent never chooses by any
other order. On success `next` prints `next: <owner>/<repo>#<n> order=<value>` and exits 0.

When `next` (or any other command) stops, it prints `stop: <reason>: <detail>` and exits 3; exit 2 is a usage
error and exit 1 a `gh` error, reported as it stands. The agent reports the reason and the detail and responds:

| Reason | Agent response |
| --- | --- |
| `missing-order` | report the listed items and ask whether to continue with `next --skip-unordered` or to set their order values first |
| `not-ready` | describe the state the detail names (Backlog with its open blockers, Blocked, In Review, Done or assigned) and ask; pass `start --force` only after the user explicitly authorizes it |
| `nothing-ready`, `tie` | report it (a tie names every item that shares the lowest value) and ask the user to name the task |
| `incomplete-read` | report it and ask the user to name the task. Some causes stay until someone acts, and the detail names the remedy: a `REDACTED` item (a card from a repository the token cannot see) — remove the card or grant the token access; a blocker closed without a state reason (closed before GitHub recorded reasons) — reopen and re-close it so a reason is recorded; inaccessible blockers — grant the token access to their repositories |
| `not-enabled` | report that the project is not enabled and the enable step the detail names; the work is untracked unless the user enables the project; ask the user to name the task |
| `variable-unreadable` | report the fix (the token needs the Actions variables read permission); assume no value; ask the user to name the task |
| `collision` | another login is assigned as well; report it and ask before continuing; unassign nobody |
| `assignment-failed` | the claim did not take (GitHub drops an assignee without push access); report it and ask; do not continue as if claimed |
| `missing-option` | a configured Status option, the order field or a milestone is missing; stop and ask; never create or rename one |
| `config-invalid` | the configuration, a URL or an argument is invalid; report it and correct the invocation, or ask; never edit the committed configuration to get past it |
| `missing-scope` | report the exact fix command from the detail; never work around it |
| `setup-incomplete` | `check` found setup facts; report them; the project must not be enabled until they are clean |
| `parent-unordered`, `no-order-room` | `followup` could not allocate an order value; ask the user for one or for the parent's value |
| `parent-as-blocker` | a follow-up is never blocked by its parent; drop the parent from the blockers and run it again |
| `resume-disagrees` | an existing link of the follow-up disagrees with the arguments; nothing was written; report it and ask |
| `write-failed` | GitHub rejected a write (each is printed as `failed write <ref>: <why>`, or by `followup` as `failed: <step>`); report it: the reconciliation is incomplete; retry after the cause is fixed; never proceed to selection or treat the claim as made |
| any other | report it and ask the user to name the task |

### Naming, announcing and reading

When the user names the task, it is used if it is Ready. A named task that is not Ready is described — Backlog
with its open blockers, Blocked, In Review, Done or assigned — and the agent asks before any claim; `start`
refuses it with `not-ready` unless `--force` is passed, and `--force` is passed only after the user explicitly
authorizes it.

**Resume.** A task recorded in the `tracker.md` of an active change of this repository
(`openspec/changes/<name>/tracker.md`) is a **resume** of that change when it is In Progress and claimed by the
authenticated user, or still Ready because an earlier intake stopped after writing `tracker.md` and before the
claim. Reuse that change and create no other; report no conflict. When the issue is not yet assigned to the
authenticated user, make the missing claim with `start` (*The claim*); otherwise repeat no claim.

The ship flow archives a change before it opens the pull request. So an archived `tracker.md`
(`openspec/changes/archive/*/tracker.md`) is a resume as well while its pull request is missing or still open:
continue that change by `openspec/schemas/superspec/entrypoints/ship-resume.md`, without a new claim. When the pull
request is merged or closed it is not a resume, and the state of the issue decides.

More than one such `tracker.md` recording the same issue, or a `tracker.md` whose `Repository` line names a
different repository than the issue's: stop and ask the user.

Before creating the change, tell the user which task was chosen and why — its order value from `next`, or the
user's naming. Then read the issue and follow its links — the RFC or specification section, pull requests,
linked documents, specs, the parent and the sub-issues — until the context is complete, and write the
substantive findings into the brainstorm.

### The claim

Create the change, write `tracker.md` (*tracker.md*), and only then claim the task with `project_flow.py
start`. The claim assigns the authenticated user with the add-assignees operation (never replacing existing
assignees), sets In Progress, re-reads the assignees and syncs that item; it prints `started:
<owner>/<repo>#<n>`. Assignment means "started" on a board that uses this flow. A resume skips the claim.

### Issue-only intake

When the user names an issue instead of a board:

1. resolve the repository explicitly: from the issue URL, or from the checkout's remote for a bare number,
   asking when that is ambiguous;
2. list the projects that contain the issue;
3. use the only one, and ask when there are several.

With no project, or with a project that `PROJECT_URL` does not name, the work is **untracked from then on**:
report it, read the issue for context only, write no `tracker.md`, make no claim, and write nothing to any board
or issue, at intake or in the ship flow. The pull request body may carry a non-closing reference such as
`Refs <owner>/<repo>#<n>`.

### Follow-up work

During a tracked change, first finish the work that no open decision blocks. Work that fits the approved scope and
needs no new brainstorm is done in the same change. Larger work is filed with `project_flow.py followup`, which creates
the issue in the `--repo` repository, prints its number at once, makes it a sub-issue of the originating issue
with that issue's milestone, adds native "blocked by" links only to the blockers given (never the parent), adds
it to the project and gives it an order value after the parent's existing follow-ups. A failure after the issue
exists prints `created: #<n>` and `missing: <steps>`; `--resume <n>` with the original arguments completes only
the missing steps. The follow-up's body links the change's pull request, so when the change has none yet,
first open it as a draft (with the closing keyword for the tracked issue in its body) and pass its real URL —
never a placeholder. The pull request body lists every follow-up issue the change filed. When the size or the
scope of a finding is unclear, ask the user.

## tracker.md

### Purpose and fields

For tracked work, create `openspec/changes/<name>/tracker.md` right after the change is created and **before
the claim**, so an interrupted intake resumes from it. It records the tracked association:

```markdown
- Repository: <owner>/<repository>
- Project: <project title> (<project URL>)
- Issue: <owner>/<repository>#<number>
- Source documents: <repo-relative paths or URLs read for the task>
- Created: <YYYY-MM-DD>
- Implementation PR: <number or URL>
```

`tracker.md` is not a planning artifact, and no planning review covers it. Its `Repository` line is an issue
write target, not a note: it records the issue's own repository, read at intake, and every issue write of the
change names it with `--repo` (or an issue URL that carries it); the checkout's repository is never assumed
for an issue write. When the issue's repository cannot be established — no `Repository` line, or an issue that
does not resolve to one — stop and ask instead of writing. The `Project` line is the URL the tracked commands
take as `--project`. The implementation PR line is written into the archived copy, in the same commit that
records the pull request in the archived `finalize.md`, so that no later commit moves the reviewed head for
it. `openspec validate --all` tolerates `tracker.md`, and `reviews/` of older changes.

### Statuses and outcomes

The item is In Progress from the claim. Every later Status follows the facts (*Next task*, *Statuses are
derived*); the agent changes facts, never the Status:

- **In Review** follows when the ship flow marks the pull request ready for review (*Marked ready*).
- **Done** follows the closed issue (*After the merge*).
- **Outcome `merge-locally`** — see *Local merge*.
- **Outcome `discarded`** — report it and ask whether to release the claim (remove the assignment) or
  add the blocked label; then run `sync` once.
- **Outcome `kept-as-is`** — keep the claim, so the item stays In Progress.

The issue writes the agent may make are the claim (`start`), the blocked label, its own assignment, follow-up
issues (`followup`) and closing the issue in the cases *Tracked work in the ship flow* names.

## Tracked work in the ship flow

These steps come on top of the schema's `finalize` step, and only for a change with a `tracker.md`. No step writes a
Status. The commands are in the `github-project` skill.

### The draft pull request

Put these into the pull request body, outside the markers of the orientation section:

- a closing keyword for the tracked issue (`Closes <owner>/<repo>#<n>`);
- the list of follow-up issues that the change filed.

The commit that records the pull request in the archived `finalize.md` also writes its line in the archived
`tracker.md`.

### Marked ready

After the pull request is marked ready for review, run `project_flow.py sync` once and confirm that the item is In
Review, **without writing that Status**. Done is as good when auto-merge was faster.

- **Only a complete run confirms:** it exits 0 and prints `sync: complete`. After `sync: partial` or any other exit,
  report that the Status could not be confirmed and why.
- **Keyword lag:** GitHub links a closing keyword to the issue asynchronously. When a complete run does not show In
  Review, run `sync` once more before reporting "not In Review", and name the lag in the report.
- **Another Status:** when the item is derived as something else, for example Blocked because of the label, report the
  derived Status and the reason, and go on with the ship flow.

### Local merge

For the outcome `merge-locally`, ask the user before any push to the default branch. Only after that push succeeded,
close the issue, in the repository that `tracker.md` records, with a comment naming the pushed commit. Then run
`project_flow.py sync`, so that Done is derived.

- **Push rejected** (for example by branch protection): report it, do not retry and do not bypass the protection,
  offer a follow-up pull request, and leave the issue open and the claim in place.
- **User declines the push:** leave the issue open and the claim in place, and offer the same follow-up pull request.
- **Follow-up pull request:** the spec sync and the archive count as already done. In Review follows once it is open and
  ready for review, and Done follows its merge.

### After the merge

1. **Issue still open:** the closing keyword should have closed it. If it did not (a keyword closes an issue only on a
   merge into the default branch), close it with a comment linking the pull request, with `--repo` set to the
   `Repository` line of `tracker.md`, and report that the automation missed it. If closing fails, report it; the item
   is not Done until the issue is closed.
2. **Done last:** run `project_flow.py sync` once and confirm that the item is Done. If it still is not, report it.
   Read `sync`'s own exit status, never a pipeline's. After an incomplete run (see *Marked ready*) report the stop, or
   the partial summary with its `unreadable`, conflict and `skipped` lines, and make no Ready report from its output.
3. **Report**, only after a complete `sync`, the items that the merge made Ready and every follow-up issue that the
   change filed. The items made Ready are those that are both in the `ready:` lines of that `sync` (*Statuses are
   derived*) and in the merged issue's blocking list
   (`gh api repos/<owner>/<repo>/issues/<n>/dependencies/blocking`, every page). Never rely on this run's writes: the
   repository's workflow may have written Ready first.

**Closed without a merge:** report the pull request, do **not** close its issue, and let the Status be derived from the
remaining facts (In Progress while the claim stays, no other ready closing pull request is open and there is no
blocked label).

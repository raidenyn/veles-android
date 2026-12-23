---
name: github-project
description: Run tracked work on a GitHub Project with scripts/project_flow.py. Use when the user names a GitHub Project or view URL, an issue URL or an issue number as the source of work ("pick up the next task from <project URL>", "work on <owner>/<repo>#<n>"), and in the ship flow and after the merge of a tracked change.
---

# github-project

Commands only. The rules they serve are in `docs/superspec-workflow.md`: *Next task* and *tracker.md* before
intake, *Tracked work in the ship flow* from the draft pull request on. Each step names the section that decides
whether and when to run it; when this skill and the doc seem to differ, the doc wins. Project setup is in
`docs/github-project-setup.md`.

Placeholders: `<project URL>` is the project the user named (a view URL works too); `<owner>/<repo>#<n>` is the
tracked issue, in its own repository. Every command runs from the repository root. A stop prints
`stop: <reason>: <detail>` and exits 3; the response to each reason is the table in *Next task*, *Selecting
the task*.

```bash
THIS_REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner) && [ -n "$THIS_REPO" ] \
  || echo "THIS_REPO unresolved: stop"   # --repo: where PROJECT_URL is read and follow-ups are created
PF="python3 -I scripts/project_flow.py"
PF_ENV=$(python3 -I -c 'import json; print(json.load(open(".github/project-flow.json")).get("environment", ""))')
```

The enabled project is the `PROJECT_URL` variable (repository-level, or in the environment named in
`.github/project-flow.json`); `PF_ENV` is that environment's name, empty for the repository level.

Add `--dry-run` to any writing command to print its writes without making them.

## Intake

1. **Scope precheck** — see *Next task*, *When this applies* (the missing-scope rule):

   ```bash
   gh auth status                     # lists the token scopes
   gh auth refresh -s project         # the fix command that section names
   ```

2. **Issue-only intake** — see *Next task*, *Issue-only intake*. List the issue's projects (page with
   `-f cursor=<endCursor>` while `hasNextPage` is true) and read the enabled project (HTTP 404: none):

   ```bash
   gh api graphql -f query='
   query($o: String!, $r: String!, $num: Int!, $cursor: String) {
     repository(owner: $o, name: $r) { issue(number: $num) {
       projectItems(first: 50, after: $cursor) {
         pageInfo { hasNextPage endCursor } nodes { project { title url } } } } }
   }' -f o=<owner> -f r=<repo> -F num=<n>
   if [ -n "$PF_ENV" ]; then gh api "repos/$THIS_REPO/environments/$PF_ENV/variables/PROJECT_URL" --jq .value
   else gh api "repos/$THIS_REPO/actions/variables/PROJECT_URL" --jq .value; fi
   ```

3. **Pickup** without a named task — see *Next task*, *Selecting the task*:

   ```bash
   $PF next --project "<project URL>" --repo "$THIS_REPO"
   $PF next --project "<project URL>" --repo "$THIS_REPO" --skip-unordered   # only after the user agrees (missing-order)
   ```

   Success ends with `next: <owner>/<repo>#<n> order=<value>`.

4. **Resume check** — see *Next task*, *Naming, announcing and reading* (*Resume*). Lists the active and archived
   changes that record the issue, the `Repository` line of each, and the issue's assignees and the authenticated
   user; a claim the *Resume* paragraph calls for is step 7. An archived one counts only while its pull request is
   missing or open:

   ```bash
   grep -ls "Issue: <owner>/<repo>#<n>$" openspec/changes/*/tracker.md openspec/changes/archive/*/tracker.md
   grep -HE "^- (Repository|Implementation PR):" <each tracker.md found>
   gh pr view <PR of an archived one> --json state --jq .state
   gh issue view <n> --repo <owner>/<repo> --json assignees --jq '[.assignees[].login]'
   gh api user --jq .login
   ```

5. **Read the issue** — see *Next task*, *Naming, announcing and reading*:

   ```bash
   gh issue view <n> --repo <owner>/<repo> --comments
   ```

6. **Write `tracker.md`** — the fields are in *tracker.md*, *Purpose and fields*.

7. **Claim** — see *Next task*, *The claim*:

   ```bash
   $PF start <owner>/<repo>#<n> --project "<project URL>" --repo "$THIS_REPO"
   $PF start <owner>/<repo>#<n> --project "<project URL>" --repo "$THIS_REPO" --force   # never without the user's explicit authorization (Next task)
   ```

   Success ends with `started: <owner>/<repo>#<n>`.

## During the change

8. **Draft PR** — see *Next task*, *Statuses are derived* and *Follow-up work*. The body is the template in
   step 11:

   ```bash
   gh pr create --draft --title "<type>(<scope>): <change-name>" --body-file <body.md>
   ```

9. **Blocked label and release** — see *tracker.md*, *Statuses and outcomes*. The label name is
   `blocked_label` in `.github/project-flow.json`:

   ```bash
   gh issue edit <n> --repo <owner>/<repo> --add-label <blocked label>
   gh issue edit <n> --repo <owner>/<repo> --remove-label <blocked label>
   gh issue edit <n> --repo <owner>/<repo> --remove-assignee @me
   $PF sync --project "<project URL>" --repo "$THIS_REPO"
   ```

10. **Follow-up issue** — see *Next task*, *Follow-up work*. `--pr` takes the real URL of the change's PR
    (`gh pr view --json url --jq .url`; step 8 creates it when there is none). `--change-dir` is the change's
    directory, the archived one once it is archived. Write the body to a file; repeat `--blocker` per blocker:

    ```bash
    $PF followup --project "<project URL>" --repo "$THIS_REPO" \
      --parent <owner>/<repo>#<n> --title "<title>" --body-file <body.md> \
      [--blocker <owner>/<repo>#<m> ...] --pr <PR URL> \
      --change-dir <openspec/changes/… or openspec/changes/archive/…> --found-at "<file:line or step>"
    ```

    It prints `created: #<m>` at once. After a later failure it prints `missing: <steps>` and
    `resume with the same arguments and --resume <m>`: re-run the exact command line with `--resume <m>` added.
    The PR body's follow-up list is the template in step 11.

## Ship flow

11. **PR body** — see *The draft pull request*. Keep the orientation section that the schema writes, and add outside
    its markers:

    ```markdown
    Closes <owner>/<repo>#<n>

    ## Follow-up issues
    - <owner>/<repo>#<m> — <title>
    ```

    ```bash
    gh pr edit <pr> --body-file <body.md>
    ```

12. **Record the PR** in `tracker.md` — see *tracker.md*, *Purpose and fields*, and *The draft pull request*.

13. **Sync and read the Status back**, after the schema marked the pull request ready — see
    *Marked ready*. The field name is `status_field` in `.github/project-flow.json`:

    ```bash
    $PF sync --project "<project URL>" --repo "$THIS_REPO" > <sync.out>; rc=$?; cat <sync.out>; echo "sync exit $rc"
    [ "$rc" -eq 0 ] && grep -qx 'sync: complete' <sync.out>   # else (sync: partial or a stop): confirm nothing
    gh api graphql -f query='
    query($o: String!, $r: String!, $num: Int!, $cursor: String) {
      repository(owner: $o, name: $r) { issue(number: $num) { state
        projectItems(first: 50, after: $cursor) { pageInfo { hasNextPage endCursor }
          nodes { project { url }
            fieldValueByName(name: "<status field>") {
              ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } }
    }' -f o=<owner> -f r=<repo> -F num=<n>
    ```

    Take only the node whose `project.url` is the enabled project (the `PROJECT_URL` value). While it is not
    found and `hasNextPage` is true, repeat with `-f cursor=<endCursor>`. A node that is never found, a failed
    page or an empty Status confirms nothing: report "could not confirm" with the reason. A complete run that
    reads back another Status: run this step once more (GitHub links the closing keyword asynchronously)
    before reporting "not In Review", and name that lag in the report.

## After the merge

14. **Post-merge check** — see *After the merge*. Read the Status back as in
    step 13. Its step 3 compares this `sync`'s `ready: <owner>/<repo>#<n> order=<value>` lines with the
    blocking list (the line formats are in *Next task*, *Statuses are derived*):

    ```bash
    gh issue view <n> --repo <owner>/<repo> --json state
    gh issue close <n> --repo <owner>/<repo> --reason completed --comment "Completed by <PR URL>"
    $PF sync --project "<project URL>" --repo "$THIS_REPO" > <sync.out>; rc=$?; cat <sync.out>; echo "sync exit $rc"
    [ "$rc" -eq 0 ] && grep -qx 'sync: complete' <sync.out> && grep '^ready: ' <sync.out>   # else: incomplete, no report
    gh api --paginate repos/<owner>/<repo>/issues/<n>/dependencies/blocking \
      --jq '.[] | "\(.repository_url | sub("^https://api.github.com/repos/"; ""))#\(.number)"'
    ```

15. **Local merge** — see *Local merge*:

    ```bash
    gh issue close <n> --repo <owner>/<repo> --reason completed --comment "Completed by <pushed commit SHA>"
    $PF sync --project "<project URL>" --repo "$THIS_REPO"
    ```

## Setup check

16. See `docs/github-project-setup.md`:

    ```bash
    $PF check                               # .github/project-flow.json, offline
    $PF check --project "<project URL>"     # fact: / warning: lines; stop: setup-incomplete while a fact remains
    ```

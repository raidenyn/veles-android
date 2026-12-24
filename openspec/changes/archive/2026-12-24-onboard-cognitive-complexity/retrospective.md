# Retrospective

## Wins
- The tool measurements in the design held: the baseline has exactly the 308 entries it predicted, per language.
- The ratchet and the failure handling needed no change in review.

## Misses
- The first whole-branch review found two silent bypasses in TypeScript (suppression comment forms, a regex rewrite of
  accessors) and `show` failing on absolute paths. Each needed a further review round (4 in all).
- Two review findings graded low contradicted spec MUSTs (detekt pin, `@Suppress` forms); they were fixed only at verify.

## Plan deviations
- Biome scores no accessor or static block, so the check rewrites them in its staged copy (design D5).
- complexipy runs in a child process, and `tools.json` has no Python 3.8 Linux x86_64 wheel.

## Skill/workflow compliance
- Test-first per task and per fix; a fresh reviewer per round.

## Surprises
- A text rewrite in front of a third-party scorer fails silently; rewrite only at spans the tool itself reports.

## Promote candidates
- For a check that must not pass silently, test evasion forms per language from the start.

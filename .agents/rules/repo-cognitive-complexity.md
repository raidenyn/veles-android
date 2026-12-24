---
trigger: always_on
---

Every new function in Kotlin, TypeScript/JavaScript, Python and Rust, tests and scripts included, scores at
most 15 on cognitive complexity. Each branch, loop and catch adds one, and one more for every level it is
nested in. Split a function while you write it, not after the check failed.

- Before you change a file, run `python3 -I verify/complexity/cli.py show <files>`. It lists the functions
  that are above the limit or close to it, so that your plan can include the split.
- A function listed in `verify/complexity/baseline.tsv` may stay above 15, but it must not get worse. You need
  not refactor it.
- There are no exemptions: no suppression comment or annotation, and no number raised by hand.
- After an improvement, a rename or a split run `python3 -I verify/complexity/cli.py update` and commit the
  file. When it refuses, the code got more complex: change the code.

The verify gate checks this at every turn end, and CI on every pull request: `docs/cognitive-complexity.md`.

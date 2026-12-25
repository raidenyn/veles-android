# Retrospective

- **Wins:** the split was generated and measured at planning, so apply only repeated it; `compare-graph.sh` proves the producer tasks equal on three simulated systems.
- **Misses:** the first version of the comparison could report "equal" without running its simulated tools; the planning review found it.
- **Plan deviations:** `origin/master` (#251) was merged before the first edit. No ruling was needed.
- **Workflow compliance:** the contract test was applied first and seen to fail; one whole-branch review round; verify passed in iteration 1.
- **Surprises:** `/tmp` of the machine ran full during planning; scratch work moved to `~/.cache`.
- **Promote candidates:** none.

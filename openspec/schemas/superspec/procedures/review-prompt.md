# Apply review prompt

Start the prompt with the exact marker for the `reviewer-implementation` child role from the [child role marker](../references/child-role.md). The rest is the executor's own reviewer prompt body (task reviewer, re-review or code reviewer template with its review package and inputs), without the template's model line and Model Selection advice, plus the [round procedure](round.md)'s request for the final `Verdict:` line and the class mapping below. Always give the review package path; the reviewer reads the diff from it.

If the Superpowers templates and scripts are missing too, the prompt is the head review's question applied to the branch, with `git diff <merge base>...HEAD` (or the fix range) inline, and the round lines go under "Decided without you" in place of a ledger.

Classes: Critical, Important and Minor are critical, high and low; a task reviewer's spec-compliance ❌ counts as at least one high; in a re-review a NOT ADDRESSED finding keeps its original class and new breakage counts by its own severity; the controller grades "⚠️ Cannot verify" items as the executor does, a confirmed gap counting as high. The controller counts the classes from the reported findings by this mapping. When its count differs from the `Verdict:` line, its count decides the loop; the line still decides whether the round ran.

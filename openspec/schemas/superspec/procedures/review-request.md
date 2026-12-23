# Review request

GitHub requests code owners. When `gh pr view <n> --json reviewRequests,reviews` shows no request and no review, run `gh pr edit <n> --add-reviewer <owner>` with the repository owner; if it fails, say so in the report and do not request again in this context.

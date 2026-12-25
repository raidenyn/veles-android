# Failed round definition

A round has failed when the call that starts the separate child agent fails, when the child's last non-empty output line, ignoring Markdown emphasis, backticks and colour codes, is not the verdict, or when the environment cannot start a child on the chosen reviewer's model and effort (or the session's model when the reviewer is the session's own).

Read this definition before deciding that a round ran: a call that returns with a malformed or missing verdict is a failed round, and a failed round gives no findings even if its output holds some. A call killed by a time limit is not a failed round; the retry procedure says how it is rerun.

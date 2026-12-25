# Push rejected

The Push rule is `git push -u origin <feature branch>`, never forced. When it is rejected because the remote moved, run `git pull --no-rebase origin <feature branch>`, resolving conflicts as under Monitoring, run the tests, and push again.

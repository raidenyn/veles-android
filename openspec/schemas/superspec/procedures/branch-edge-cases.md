# Branch edge cases

- **On the integration branch**: proceed, and say that finalize will create `change/<change-name>`.
- **Detached HEAD**: warn the user that finalize will use its escape hatch (there is no branch to merge into). Proceed with apply on the detached HEAD; step 1 applies as usual.

# Checked tree

Verify records, finalize Gate compares: checkout tree without its receipts/decision log; committing them changes nothing; other changes do.

Run bash in a checkout (another shell, quoted heredoc). A non-zero exit gives no checked tree; the checkout's own index and working tree do not change; gitignored files are not included. Replace `<change-name>` with change name.

```bash
cd "$(git rev-parse --show-toplevel)" || exit 1
c="openspec/changes/<change-name>"
idx="$(git rev-parse --git-dir)/superspec-checked-tree.$$.idx"
rm -f "$idx" "$idx.lock"
GIT_INDEX_FILE="$idx" git read-tree HEAD &&
GIT_INDEX_FILE="$idx" git add -A &&
GIT_INDEX_FILE="$idx" git rm -r -q --cached --ignore-unmatch -- \
  "$c/apply.md" "$c/verify.md" "$c/finalize.md" "$c/retrospective.md" "$c/brainstorm.md" &&
GIT_INDEX_FILE="$idx" git write-tree
rc=$?
rm -f "$idx" "$idx.lock"
test "$rc" -eq 0
```

`tasks.md` stays in (ticks stay at verify); new tasks need verify.

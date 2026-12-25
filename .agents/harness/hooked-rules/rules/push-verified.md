---
pointer: "Push only after verify passed for the current tree"
gates: ["^\\s*(?:\\(\\s*)?(?:(?:[A-Za-z_]\\w*=\\S*|env|command|sudo|time|nohup|exec|nice(?:\\s+-n\\s*[^-\\s]\\S*|\\s+-\\d+)?|then|do|else|\\{|!|timeout\\s+\\S+)\\s+)*(?:\\S*/)?git(?:\\s+(?:-[Cc]\\s+(?:\"[^\"]*\"|'[^']*'|[^-\\s\"']\\S*)|--(?:git-dir|work-tree|namespace)\\s+[^-\\s]\\S*|--?\\w[\\w-]*(?:=\\S+)?))*\\s+push\\b"]
requires: ["verify-pass"]
exempt: ["^(?:(?!\\bpush\\b).)*\\bpush\\b.*\\s(?:--dry-run|-n)(?:\\s|=|$)"]
---

Push only what verify passed. Run `node .agents/harness/verify-gate/cli.mjs run`, fix what it reports, then push again.

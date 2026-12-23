---
pointer: "Ready and merge need a Head review line that covers the PR head"
gates: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?gh(?:[^\\S\\n]+(?:-R|--repo)(?:(?:=|[^\\S\\n]+)(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)|\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s=;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*))*[^\\S\\n]+pr(?:[^\\S\\n]+(?:-R|--repo)(?:(?:=|[^\\S\\n]+)(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)|\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s=;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*))*[^\\S\\n]+(?:ready|merge)\\b"]
requires: ["head-review"]
exempt: ["\\bready\\b.*\\s--undo(?:[\\s)`]|$)", "\\bmerge\\b.*\\s--disable-auto(?:[\\s)`]|$)"]
---

Mark a PR ready or merge it only when its description has a `Head review:` line that covers the PR head commit. Add or update that line after a review of the current head, then run the command again. The owner can run the command by hand.

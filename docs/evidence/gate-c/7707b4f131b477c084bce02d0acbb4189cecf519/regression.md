# Gate C regression pass

One pass per computer with the two phones, 2026-12-27, scripted over DevTools. The clipboard was read from the
operating system. `regression/windows.txt` and `regression/macos.txt` hold the step lines.

| Step | Windows | macOS |
|---|---|---|
| Pair | pass | pass |
| Push from each phone | pass | pass |
| Disconnect, codes posted, reconnect, pull | pass | pass |
| Manual copy puts the code on the clipboard | pass | pass |
| Automatic copy of a pushed code, then off | pass | pass |
| Copy made to fail (the page's clipboard write replaced): "Could not copy", the clipboard did not get the code | pass | pass |
| One phone stops sharing: the other delivers; it comes back without a click | pass | pass |
| Page closed and opened | pass | pass |
| Bridge process ended | pass | pass |
| Browser ended and started | pass | pass |
| Remove a phone | pass | pass |
| Computer radio off 15 s and on: both links | pass | pass |
| Same during a pairing search | pass | pass |
| Same with a pull and pushes asked for while off: the codes arrived after recovery | pass | pass |

`P.two-computers-one-fails`: **pass**. Both computers linked to the two phones; the macOS link to the NE2215 was
closed and Windows still got its code, then the Windows links were closed and macOS still got it. Both came back.

Attempts that did not count, on macOS. Two one-phone-fails tries did not get the second phone back. In the first
(14:27 UTC) the page was still searching for it less than a minute after sharing was on again; the next step opened
the page again and both phones connected; the cause is not established. In the second (14:33) it was not back after
184 s with a finished pairing panel open, where the page waits for a click (seen before,
`docs/evidence/reconnect-recovery/a5cd33e/`). It came back by itself in the third (14:37). The first bridge-end try
did not end the process (wrong process match), and a second (14:37) has no result line.

Not shown: the radio switch at the exact moment a message is in flight; a copy that fails for a real operating
system reason.

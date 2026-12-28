# close-port on Windows: earlier driver and committed case

Two runs of each on 2026-12-27, on the same computer, phones, extension, host and apps, with nothing rebuilt or
reinstalled between them (as the agent that ran them states). Phones are phone `a` and phone `b`. The committed case ran with the tool at `bb4e4de0`.
Later commits raised its first wait for the phones and the one after the sharing switch to 150 s. The review then made the waits for messages and
the quiet windows stricter; the case did not run again after that.

| | earlier 1 | earlier 2 | case 1 | case 2 |
|---|---|---|---|---|
| Duration of the whole run, start to end (s) | 265 | 258 | 127 | 126 |
| Clean, completed | yes, yes | yes, yes | yes, yes | yes, yes |
| Violations, crossed, unfinished, ended twice, repeated sends, sends before ready | 0 | 0 | 0 | 0 |
| Open at end | 1 | 1 | 1 | 1 |
| Targets with connect waits | 4 | 4 | 4 | 4 |
| Ports | 2 | 2 | 2 | 2 |
| Host exits with code 0 (at the ending and at the clean-up) | 2 | 2 | 2 | 2 |
| Link end of phone `a`, ms after the ending | 3239 | 3179 | 3249 | 3248 |
| Link end of phone `b`, ms after the ending | 3248 | 3248 | 3276 | 3281 |
| Uncertainty, ms | ±178 | ±178 | ±225 | ±222 |
| Phone `a` transport events | 119 | 119 | 119 | 119 |
| Phone `b` transport events | 103 | 100 | 89 | 97 |

## What differs

- **Codes.** The committed case posts its codes through the test fixtures, so every code arrives. A code of the
  earlier driver came from the app's Test screen, and one for phone `b` did not always arrive.
- **Events.** Phone `a` has the same number of each kind of event in all four runs, in a different order. Phone `b`
  differs by whole exchanges: the number of replies (`reply_queue`, `notify_api`, `notify_callback`) and, in one run,
  of received records differs, also between the two earlier runs. No kind of event occurs in one driver only.
- **Times.** The earlier driver has no `times.json`: its link ends were computed from its records with the
  committed `endingTimes`. The committed case also measured the exit of the ended host, 12 ms after the ending.

Each folder holds the judgement, the host exits, the clock offsets, the link ends and the kinds of the phones' events.
The raw logs and traces stay outside the repository.

# Device matrix tool

A test tool, not product code: no package contains it. It runs one case against the unmodified
built connector page, records what crosses the real Native Messaging port, and judges the log with
the auditor that the unit tests use (`../connector/contract-oracle.ts`).

```sh
npm run build
npm run device-matrix -- <case.json> <output folder> [--fake-host] [--no-tap]
```

- Without `VELES_BROWSER_CDP` the tool starts `VELES_TEST_CHROMIUM` with `dist/` and a new profile.
  `--fake-host` registers `fake-host.ts` in that profile, for a run without phones.
- With `VELES_BROWSER_CDP` it attaches to that Chrome over a loopback tunnel. Set
  `VELES_EXTENSION_PATH` to load the extension from a folder on Chrome's computer, or
  `VELES_EXTENSION_ID` when it is loaded already. The host is the one registered there.
- `--no-tap` runs the same case without the tap and stores only page texts. Such a case waits with
  `text` steps, because there is no port log to wait on.

The exit code is 0 only when every step ran, a port was opened (unless the case says
`"noPort": true`) and the judgement is clean. The judgement is of the state after the last step:
what is still open then must be ended by the case, or it is `unfinished`.

## A case

```json
{ "steps": [{ "do": "open" }, { "do": "text", "text": "Connector ready." }], "secrets": [] }
```

| `do`              | Fields                                | What it does                                                                                                       |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `open`, `newTab`  |                                       | opens a connector page                                                                                             |
| `closeTab`        |                                       | closes the present page                                                                                            |
| `click`           | `action`, `row`                       | clicks the visible button with that `data-action`, the `row`th of them                                             |
| `text`            | `text`, `timeout`                     | waits until the page shows the text                                                                                |
| `event`, `posted` | `type`, `port`, `timeout`             | waits for the next host event, or post of the page, of that type on that port or later                             |
| `control`         | `name`, `oldPort`, `events`, `target` | `closePort`, `hold`, `release` or `replay` of the tap; `events` is `"all"` or a list of `{ "type", "occurrence" }` |
| `stopWorkers`     |                                       | stops the service worker                                                                                           |
| `screenshot`      | `name`                                | a picture, with names and ids overwritten and the lists of names and codes hidden                                  |
| `pause`           | `text`                                | waits for Enter, for an action outside the browser                                                                 |
| `mark`            | `text`                                | writes a note into the log                                                                                         |
| `keepDevice`      | `name`, `row`                         | remembers the device of that phone row, or the newest one found                                                    |
| `debugConnect`    | `device`                              | connects a made-up peer to a kept device through `velesDebug`, without waiting                                     |
| `removeDebugPeer` | `row`                                 | removes it with the row's Remove button                                                                            |
| `setHint`         | `row`, `shape`                        | with no page open, stores a made-up `windows` or `macos` address for a phone                                       |

## Output

`log.jsonl`, `judgement.json` (from the raw log, with the SHA-256 of it and of the tool's sources)
and the pictures. The raw log is never written. In the stored log handles and addresses are
aliases, records and advertisements are size and SHA-256, and labels, names, installation ids and
fingerprints are removed. Name other texts that must not be stored in `secrets`. Read the output
before you commit it.

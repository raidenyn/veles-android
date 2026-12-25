## Context

Codes reach the connector page in `PullClient` (`web-extension/src/delivery/pull.ts`), which merges them into
`OtpHistory` and then acknowledges them. OTP-08 left a proven copy path: the page sends `veles.clipboard.copy` with its
token, `ClipboardCoordinator` in the service worker opens `offscreen.html`, that page asks for a last admission
(`veles.clipboard.commit`), copies with `execCommand`, and is closed. The path takes six digits and has one caller, the
diagnostic test. Manual copy writes from the focused page and does not use it.

Decisions on behaviour, the checked assumptions and the constraints are in `brainstorm.md`.

## Goals / Non-Goals

**Goals:**
- One place decides which code is copied, one place decides whether it may be copied, one place copies.
- Turning the setting off also stops a request that is already on its way.
- Delivery never waits for the clipboard and never fails because of it.

**Non-Goals:**
- Rules per bank or phone, clipboard history, clearing the clipboard, notifications, a real options page.
- A change of manual copy or of the diagnostic copy test.

## Decisions

### D1. The setting

`src/delivery/copy-setting.ts` is the only module that knows the stored form: key `veles.settings.v1` in
`chrome.storage.local`, value `{ version: 1, automaticCopy: boolean }`. Exactly this shape with `true` means on;
anything else means off. The page writes it and the worker only reads it. `ChromeLocalStore` already closes local
storage to content scripts at every worker start, and `clear()` there removes only the trust key.

### D2. What is copied: `PullClient`

`PullClientDeps` gets `onCopyable(event)`. It is called synchronously after a successful merge and before the first acknowledgement,
returns nothing, and must not throw. `PullClient` does not know the setting.

- **Answered pull:** the newest event of the answer that is live now. "Live" is measured from the pull's anchor on both clocks, as
  the history does, so a slow answer cannot copy an expired code. "Newest" is the longest `remainingLifetime`; on a tie the later one.
  The event counts even when the history dropped it because five codes of other phones expire later.
- **Push:** only when its lifetime is above 0, the history did not hold it before the merge, and this session did not bring it before,
  by a pull or a push. The last condition covers an event that the history dropped in between. The session keeps the ids of pulled
  events in a set of their own, because `pushed` also decides which push is a repeat that ends the session.
- A merge that the history refuses (cleared or removed meanwhile) copies nothing.

`OtpHistory` gets two reads for this: `has(event)` and `isLive(anchor, event)`.

### D3. Whether and how the result shows: `AutomaticCopy`

`src/connector/automatic-copy.ts` holds the state `loading | off | on`, the last result, and the calls to three ports:
`load()`, `save(on)`, `copy(code)`. It knows no DOM and no `chrome`.

- `offer(event)` waits for a load that is running, then copies only in state `on`. Offers keep their order: the worker's
  queue is first in, first out.
- Each copy gets a number. An arriving result is accepted only when its number is the newest and
  the state is `on`; the result shown before stays until then. A copy without
  an answer after 10 s, and a rejected one, count as failed.
- `set(true)` saves first and turns on afterwards; a failed save leaves it off. `set(false)` turns off and drops the
  result at once, then saves. Saves run one after another, and only the newest choice may
  change the state or report a failed save.
- `copiedByHand()` drops a failure; the app calls it after a manual copy that worked.
- `dispose()` ends the timer and ignores everything later.

The app maps a failed save to a page notice. Neither a result nor a notice touches `phase`, `failure`, a phone's
failure or the diagnostics.

### D4. The worker decides last

A new message `veles.clipboard.auto-copy` with exactly `code`, `token` and `type`. `ClipboardCoordinator.copy` takes the
code and an `authorize` function in place of token and sender; it calls it at the four points it does today, the third
one being the admission directly before the copy.

| Message | `authorize` |
|---|---|
| `veles.clipboard.copy` (diagnostic test) | the generation is valid |
| `veles.clipboard.auto-copy` | the generation is valid, and then the stored setting is on |

So a request is refused when the setting was turned off before its admission. A copy already admitted cannot be taken
back; that is a few milliseconds. The limit of 16 waiting requests, the serial order, the fresh hidden page for each
request and its closing stay as they are.

Both sides check a code with `isOtpCode` in `src/delivery/event-bounds.ts`: a string of 1 to 16 bytes of UTF-8 without control
characters, as OTP2-REC-030 says. The message to the hidden page keeps its four fields: `code`, `operationId`, `target`, `type`.

**Alternative:** a flag in the existing message. Rejected: a missing flag would turn an automatic copy into one that
ignores the setting.

### D5. The page

A section `#copy-section` between the codes and the phones: heading, state line, explanation, result line, one button.
A button and not a checkbox, because the page handles every action through `button[data-action]`, and its label says what
it does. It is disabled while the setting loads. In a second connector tab, which owns nothing, the section is hidden like the
codes and the phones.

The view model gets `automaticCopy` (texts, button, attempt number) and `title`. The phone's name comes from the same name table as the
code cards, so two phones with one name stay apart. The result line is a polite live region of its own, always present and
empty without a result. In the page's one status line the result would replace the text about the new code a few milliseconds after it
appeared. The existing `Announcer` says a changed state only, so nothing is heard twice.

## Risks / Trade-offs

- [A reconnect copies an older code over what the user copied since] → required by the RFC ("every successful pull"); the
  explanation on the page says it, and the feature is off by default.
- [A manual copy and an automatic one at the same moment: the later write wins] → accepted; both results are shown.
- [The worker dies during a copy] → the message rejects or gets no answer, which counts as failed; the next request removes a hidden
  page that was left behind.
- [A copy that worked is reported as failed because the answer came after 10 s] → accepted; the message says that the user can copy by hand.
- [Clipboard managers and other apps can read the code] → named in the explanation.
- [The shared modules change how the bundler splits files] → `test/bundle.test.ts` lists the files; its list is changed on
  purpose, and the worker must still not load the crypto core.

## Migration Plan

None. A missing setting means off. After a rollback the stored key has no effect.

## Open Questions

None.

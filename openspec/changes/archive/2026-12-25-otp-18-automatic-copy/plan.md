Planning: detailed

# Automatic Copy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution in `brainstorm.md`: direct). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user can turn on automatic copying of received codes in the Chrome extension, also for a connector tab in the background, and sees when a copy failed.

**Architecture:** `PullClient` reports which code a pull or push offers. `AutomaticCopy` in the page holds the setting's state and the last result. The service worker reads the stored setting directly before each copy and uses the existing hidden clipboard page.

**Tech Stack:** TypeScript, Chrome MV3, Vitest, Playwright; no new dependency.

**Spec:** `specs/` and `design.md` in this folder.

## Global Constraints

- Work in `web-extension/`; run `./gradlew rustWasm` from the root and `npm ci` first.
- No code, merchant or amount in local or sync storage, a log, a diagnostic entry, a notice, a result, a title or an announcement.
- Tests inject clocks and never sleep. New functions score at most 15; `bootstrapOwnedConnector` stays at 17 (`python3 -I verify/complexity/cli.py show <files>`).
- Avoid the strings in `FORBIDDEN` of `test/bundle.test.ts` in production text.
- Storage key `veles.settings.v1`, value `{ version: 1, automaticCopy: boolean }`. Message type `veles.clipboard.auto-copy`. Time limit of a copy: 10 000 ms.
- Each new test file goes into the `test` script of `package.json`.

## Review Focus

- A phone reconnects while the setting still loads: the code is copied once the setting is known to be on (Task 3).
- The user clicks off, on, off quickly: the last click wins, in the page and in storage (Task 3).
- An answer that took longer than the event had left: nothing is copied (Task 2).
- The page ends during a copy: no error and no late render (Task 3).
- Two phones with one name: the result says which one (Task 5).

## Order

1 (copy path) and 2 (what to copy) are independent. 3 needs nothing. 4 needs 1 to 3. 5 needs 4. 6 needs 5. After Task 1 only the diagnostic copy uses the path; after Task 2 the report goes to an empty function in the app; nothing is copied automatically until Task 4, and until Task 5 the user has no button to turn it on.

---

### Task 1 (tasks.md 1.1): Setting and copy path

**Files:** Create `src/delivery/copy-setting.ts`, `test/delivery/copy-setting.test.ts`. Modify `src/delivery/event-bounds.ts`, `src/background/clipboard.ts`, `src/background/services.ts`, `src/offscreen.ts`; tests `test/clipboard.test.ts`, `test/background-services.test.ts`, `test/offscreen.test.ts`, `test/bundle.test.ts`.

**Interfaces — Produces:**

```ts
// copy-setting.ts
export const SETTINGS_KEY = 'veles.settings.v1';
export interface SettingsArea {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
}
export function readAutomaticCopy(area: SettingsArea): Promise<boolean>; // never rejects; false when unreadable
export function writeAutomaticCopy(area: SettingsArea, on: boolean): Promise<void>; // rejects when refused
// event-bounds.ts
export function isOtpCode(value: unknown): value is string;
// background/clipboard.ts: ClipboardApi loses `authorize`; copySyntheticCode is renamed
copy(code: unknown, authorize: () => Promise<boolean>): Promise<{ ok: boolean }>;
export function copyCode(code: unknown, doc: ClipboardDocument): boolean;
```

- [ ] **Step 1: Write the failing tests.**

| File | Case | Expected |
|---|---|---|
| copy-setting | write `true`, read | `true`; the stored value is exactly `{ version: 1, automaticCopy: true }` |
| copy-setting | nothing stored; `null`; `[]`; `{ version: 2, automaticCopy: true }`; `{ version: 1, automaticCopy: 'true' }`; an extra field; `get` rejects | `false` |
| clipboard | `012345`, `00A1B2`, `ก123`, 16 ASCII bytes | copied unchanged |
| clipboard | empty, 17 ASCII bytes, 6 Thai letters (18 bytes), a line break, a number | `{ ok: false }`, no hidden page created |
| clipboard | the existing cases for order, cap, revocation and failures | unchanged results with the new signature |
| services | `auto-copy` with a valid token and the setting on | one `veles.clipboard.write` with exactly `code`, `operationId`, `target`, `type`; `{ ok: true }` |
| services | setting missing or off | `{ ok: false }`, no write |
| services | the setting turns off after the write message and before its commit | commit answers `{ ok: false }` and the copy reports `{ ok: false }` |
| services | an extra field, another sender, a frozen tab | `{ ok: false }`, no write |
| services | `veles.clipboard.copy` with the setting off | still copies |
| offscreen | `00A1B2` admitted; a refused one | copied and text erased; not copied |

- [ ] **Step 2: Run** `npx vitest run test/delivery/copy-setting.test.ts test/clipboard.test.ts test/background-services.test.ts test/offscreen.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `services.ts` passes `() => lifecycle.valid(token, sender)` for the diagnostic message, and for `auto-copy` a function that first awaits this and then `readAutomaticCopy(api.storage.local)`. Add `'veles.clipboard.auto-copy': 'code,token,type'` to `fields`. The justification of the hidden page becomes `Copy a one-time code to the clipboard`. Add `local` storage to the fake `api` of the services test.
- [ ] **Step 4: Run** the four files, then `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:bundle`. The bundle test may list another shared chunk: check that it holds only the setting or the bounds, then change `chunkBases`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): let the clipboard helper copy any code while automatic copy is on`

### Task 2 (tasks.md 1.2): Which code a delivery offers

**Files:** Modify `src/delivery/history.ts`, `src/delivery/pull.ts`, `src/connector.ts` (`createPullClient`: `onCopyable: () => undefined` for now); tests `test/delivery/history.test.ts`, `test/delivery/pull.test.ts`, `test/delivery/push.test.ts`, and any other test that builds a `PullClient`.

**Interfaces — Produces:**

```ts
// OtpHistory
has(event: OtpEventRecord): boolean;                        // held now, by eventKey
isLive(anchor: PullAnchor, event: OtpEventRecord): boolean; // lifetime left since the anchor on both clocks
// PullClientDeps
/** The code that this delivery offers for copying: the newest of a pull, or a new push. */
onCopyable(event: OtpEventRecord): void;
```

- [ ] **Step 1: Write the failing tests.**

| Case | `onCopyable` |
|---|---|
| pull with lifetimes 100, 400, 250 | once, the event with 400 |
| pull with 300, 300 | the second |
| the same answer to a second pull | again, the same event |
| pull empty; only lifetime 0; blocked; malformed; answered after `history.clear()` | not called |
| lifetime 5, answered 6 s after the request on the monotonic clock, and once on the wall clock only | not called |
| the history is full with five later codes of another phone | called although the event is not kept |
| new push | once, before the acknowledgement is sent |
| push with lifetime 0; push of an event that a pull brought, also after the history dropped it; repeated push; repeated push after the history dropped the event; push after `removePhone` | not called |
| the acknowledgement of a push is refused by the transport | was called once |

- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** In `answer()` call it after `onAnswered` and before the acknowledgements; in `pushed()` read `has` before `merge` and call it before `acknowledge`. Add `pulled: Set<string>` to `Session`, filled in `answer()` after the merge; leave the meaning of `pushed` and `repeated` as it is. Put the choice of the newest event in its own function.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): report the code that a pull or push offers for copying`

### Task 3 (tasks.md 2.1): `AutomaticCopy`

**Files:** Create `src/connector/automatic-copy.ts`, `test/connector/automatic-copy.test.ts`.

**Interfaces — Produces:**

```ts
export const COPY_TIMEOUT_MS = 10_000;
export interface AutomaticCopyPorts {
    load(): Promise<boolean>;
    save(on: boolean): Promise<void>;
    copy(code: string): Promise<boolean>;
}
export type AutomaticCopyState = 'loading' | 'off' | 'on';
export interface AutomaticCopyResult { peerId: string; outcome: 'copied' | 'failed'; attempt: number }
export interface AutomaticCopyDeps {
    ports: AutomaticCopyPorts;
    onChange(): void;
    onSaveFailed(on: boolean): void;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}
export class AutomaticCopy {
    get state(): AutomaticCopyState;            // 'loading' until load() ended
    get result(): AutomaticCopyResult | null;
    load(): Promise<void>;                      // never rejects; a rejected port means off
    set(on: boolean): Promise<void>;            // never rejects; ignored while loading
    offer(event: Pick<OtpEventRecord, 'phoneInstallationId' | 'code'>): Promise<void>; // never rejects
    copiedByHand(): void;
    dispose(): void;
}
```

- [ ] **Step 1: Write the failing tests.**

| Case | Expected |
|---|---|
| load gives `false`, or rejects | `off`; an offer calls no `copy` |
| load gives `true` | `on`; an offer calls `copy` once with the exact code |
| offer while loading, then `true`; then `false` | copied after the load; not copied |
| `set(true)` with a pending save | `off` until it ended, then `on` |
| `set(true)` with a refused save | `off`, `onSaveFailed(true)` |
| `set(false)` with a pending save | `off` at once, result `null`, an offer copies nothing |
| `set(false)` with a refused save | `off`, `onSaveFailed(false)` |
| `set(false)` whose save is refused after `set(true)` was called, whose save works | `on`, no `onSaveFailed` |
| `set(true)`, `set(false)` before the first save ended; and off, on, off | saves run in this order, the state at the end is `off` |
| `copy` gives `true`; `false`; rejects | `copied`; `failed`; `failed`, each with the phone and a new attempt number |
| `copy` never answers | `failed` after 10 000 ms of the injected clock; an answer after that changes nothing |
| two offers, the first answers last | only the result of the second |
| a `failed` result, then an offer whose copy is pending | still the `failed` result, until the new copy ends |
| turned off while `copy` runs | the late answer sets no result |
| `copiedByHand()` | a `failed` result goes, a `copied` one stays |
| `dispose()` during load, save and copy | no later `onChange`, no timer left |

- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement** as design D3 says: one promise chain for saves with a counter for the newest choice, and a counter for the newest copy.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): add the state of automatic copy`

### Task 4 (tasks.md 2.2): App and bootstrap

**Files:** Modify `src/connector.ts`, `src/connector/view-model.ts` (`Notice`, `ViewModelContext`), `src/connector/panels.ts` (`noticeText`), `test/delivery/connector-fixture.ts`, `test/delivery/connector-push.test.ts`, `test/connector/session-harness.ts` (option `automaticCopy?: AutomaticCopyPorts`, passed on to the app); create `test/delivery/connector-copy.test.ts`.

**Interfaces — Consumes:** Tasks 1 to 3. **Produces:**

```ts
ConnectorAppDeps.automaticCopy?: AutomaticCopyPorts;  // without it the setting loads as off
ConnectorAction: { type: 'set_automatic_copy'; on: boolean }
ViewModelContext.automaticCopy?: { state: AutomaticCopyState; result: AutomaticCopyResult | null };
Notice: { kind: 'setting_not_saved'; on: boolean }
```

Notice texts: on `Automatic copy stays off: the setting could not be saved. Try again.`; off `Automatic copy is off on this page, but the setting could not be saved. It may be on again after a reload.`

- [ ] **Step 1: Write the failing tests.** First move `idle` and `push` from `connector-push.test.ts` to `connector-fixture.ts`, give `push` a parameter for the sequence, and give `push` and `eventBytes` one for the code (default `CODE`), so that two copies can be told apart. `ConnectorApp` has `readonly automaticCopy: AutomaticCopy`; the tests read state and result there, because the view model shows them only from Task 5 on.

| Case | Expected |
|---|---|
| no stored setting, a pull and a push | `copy` not called |
| setting on, the opening pull with one event; then Refresh with the same event | `copy` twice with the same code; one card |
| setting on, a push | `copy` once; one `event_ack` |
| `copy` never answers, a push | the `event_ack` is sent all the same |
| two phones push one after the other | two copies in that order; the result names the second phone's id |
| `copy` gives `false` with two phones connected | the result is `failed`; both sessions open, the card stays, no `disconnect` or `connect` posted, `phoneFailureCodes` empty, no page failure |
| after a failure, another push | copied and acknowledged |
| after a failure, a manual copy that works; one that fails | the result is `null`; stays `failed` |
| `set_automatic_copy` on and off | `save` gets the value; after off a push is not copied |
| a refused save | the notice, by `kind` and text; no code in it |
| view models and diagnostics after a copy | hold the code in `codeCards` only |

- [ ] **Step 2: Run** the file. Expected: FAIL.
- [ ] **Step 3: Implement.** Create `AutomaticCopy` in the constructor before the pull client, call `load()` in `start()` before `restartHost`, without awaiting it; `onCopyable: (event) => void this.automaticCopy.offer(event)`; dispose it in `dispose()`. A function `automaticCopyPorts(token)` beside `sessionHistoryPorts` holds the Chrome side: `readAutomaticCopy` and `writeAutomaticCopy` on `chrome.storage.local`, and `sendMessage({ type: 'veles.clipboard.auto-copy', token, code })` with `ok === true` as success. Pass it in `bootstrapOwnedConnector` without adding a branch there.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, and `python3 -I verify/complexity/cli.py show web-extension/src/connector.ts` from the root. Expected: PASS; no listed score rose.
- [ ] **Step 5: Commit** `feat(web-extension): copy new codes automatically while the setting is on`

### Task 5 (tasks.md 2.3): Section, title, announcements

**Files:** Create `src/connector/copy-panel.ts`, `test/connector/copy-panel.test.ts`. Modify `connector.html`, `src/connector/view-model.ts`, `src/connector/code-cards.ts` (export the name used for an unknown phone), `src/connector/page-view.ts`, `src/connector/announcer.ts`, `src/connector.ts` (`renderSecondaryPage` hides `copy-section` too); tests `page-view`, `page-interaction`, `announcer`, `view-model` under `test/connector/`.

**Interfaces — Produces:**

```ts
export interface CopyPanel {
    stateText: string; buttonLabel: string; buttonEnabled: boolean; turnOn: boolean;
    resultText: string | null; failed: boolean; attempt: number | null;
}
export function copyPanel(state: AutomaticCopyState, result: AutomaticCopyResult | null, names: ReadonlyMap<string, PhoneName>): CopyPanel;
ConnectorViewModel.automaticCopy: CopyPanel;
ConnectorViewModel.title: string;
```

Fixed texts:

| Element | Text |
|---|---|
| `#copy-heading` | `Automatic copy` |
| `#copy-state` | `Reading the setting…`, `Automatic copy is off.`, `Automatic copy is on.` |
| `#copy-help` | `When this is on, each new code that a phone sends is copied to the clipboard at once, also while this tab is in the background. Each time a phone answers a request for its codes, for example after it connects, its newest code is copied again. This replaces what is on the clipboard, and other apps on this computer can read it. It applies to all phones.` |
| `#copy-result` | `The last code from <name> was copied.`, `The last code from <name> could not be copied. If it is still listed, copy it by hand.` |
| `#copy-button` | `Turn on automatic copy`, `Turn off automatic copy`; while loading the first one, disabled |
| `document.title` | `Veles OTP Connector`; while `failed` `Not copied – Veles OTP Connector` |

`<name>` is `fullName()` of the phone, so two phones with one name show their fingerprints; an unknown phone is `Paired phone`.

- [ ] **Step 1: Write the failing tests:** each row of the table; two phones with one name; the button sends `set_automatic_copy` with `on: true` when off and `on: false` when on, and keeps the focus when its label changes; the title changes on a failure and back; the section is hidden in a second tab; no text of panel, title or announcement contains the code. Result line: a new attempt changes its text, also when the wording is equal; the same model again leaves the node untouched; the text about the new code stays in `#announcer`. Announcer: `Automatic copy is on.` is announced after a click, and the change from loading to off or on is not.
- [ ] **Step 2: Run** the five files. Expected: FAIL.
- [ ] **Step 3: Implement.** The section stands between `codes-section` and `phones-section`. `#copy-result` has `role="status"` and `aria-live="polite"`, is never hidden, and is empty without a result; for an even attempt number its text ends with the no-break space that `announcer.ts` calls `AGAIN` (export it), so that equal wording is read again. The button is a fixed action `set_automatic_copy` whose `data-handle` is `on` or `off`. `#copy-result` gets the class `failed`, coloured `--veles-error`, on a failure.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run test:bundle`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web-extension): show automatic copy and its result on the connector page`

### Task 6 (tasks.md 3.1): Packaged extension in Chromium

**Files:** Modify `scripts/test-history-browser.mjs`, `scripts/test-connector-browser.mjs`, `test/connector/browser-harness.ts`.

- [ ] **Step 1: `test-history-browser.mjs`**, before its layout checks. The page's own token is in `chrome.storage.session` under `veles.lifecycle.<tab id>`; with it the script sends `veles.clipboard.auto-copy` from the connector page.

| Check | Expected |
|---|---|
| first open | `Automatic copy is off.` |
| off, send the code `00A1B2` | `{ ok: false }`, the clipboard is unchanged |
| click the button, reload | `Automatic copy is on.` both times |
| on, another tab in front, send `00A1B2` | `{ ok: true }`; the clipboard is exactly `00A1B2`; `chrome.runtime.getContexts` shows no `OFFSCREEN_DOCUMENT` |
| `chrome.storage.local` | holds the setting and no code |
| click the button, send again | `{ ok: false }` |

The existing layout, forced-colour and keyboard checks then cover the new section without a change.

- [ ] **Step 2: `test-connector-browser.mjs`.** Add `push(handle, keys, code)` to the harness: it delivers a `PUSH_EVENT` and takes the acknowledgement of the push. Only the first push of a session first takes and confirms the page's acknowledgement of the pull; a second wait for it would never end. `authenticate` must keep its `PhoneSide` per handle for that. Grant the clipboard permissions, turn automatic copy on before phone A connects, and check directly after phone A connected, before the search for phone B starts, because later steps consume posted messages:

| Check | Expected |
|---|---|
| the opening pull of phone A with `012345` | the clipboard holds `012345`; the result line names Phone A |
| another tab in front, push `00A1B2` | the clipboard holds `00A1B2` |
| `chrome.offscreen.createDocument` in the worker replaced by a rejecting function, another push | the failed text, the title `Not copied – Veles OTP Connector`, phone A still connected, the code on a card |
| the function put back, automatic copy turned off | the normal title; the rest of the script runs as before, with the counts of codes and the badge raised by the pushed ones |

Each push needs its own event number (from 2) and sequence (from `2n`); let `push` count them per handle.

- [ ] **Step 3: Run** `npm run build && npm run test:browser && npm run test:connector-browser` in the image `mcr.microsoft.com/playwright:v1.58.2-noble`, with `VELES_TEST_CHROMIUM` set to its Chromium. Expected: the first passes; the second gets at least as far as on the base commit `51157e0`, where it stops after the tab discard on this machine. Compare in a temporary worktree and remove it.
- [ ] **Step 4: Prove that it can fail:** let the worker skip the setting check, see the two "off" checks fail, and undo it.
- [ ] **Step 5: Commit** `test(web-extension): prove automatic copy in Chromium`

### Task 7 (tasks.md 4.1): Documentation

- [ ] **Step 1:** In `docs/otp-07-connector.md` add automatic copy to the list of what the page provides. In `docs/otp-08-background-clipboard.md`, section "Implementation", replace the sentence about the missing preference and the one about six digits by the present behaviour: two messages, the setting read at admission, codes of 1 to 16 bytes. Leave recorded results as they are.
- [ ] **Step 2: Run** the commands of `docs/agent-guidance.md` and `docs/documentation-site.md`. Expected: no finding.
- [ ] **Step 3: Commit** `docs(docs): describe automatic copy`

### Task 8 (tasks.md 5.1): Checks

- [ ] **Step 1: Run** in `web-extension/`: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:bundle`, `npm run test:browser`, `npm run package`; from the root: `openspec validate --all`, the docs checks, `node .agents/harness/verify-gate/cli.mjs run turn-end`. `build`, `test:bundle` and `package` write the same folders and may not run side by side. Expected: all pass. Never weaken a check.

### Task 9 (tasks.md 5.2): Chrome on Windows with two phones

Load the `homepc` skill first. Prepare phones and Chrome as Task 20, Steps 1 and 2, of `openspec/changes/archive/2026-12-25-otp-17-chrome-connector-ux/plan.md` says: compare certificates before an install, never clear app data, stop on a signer mismatch. Another task may use the phones: when they are not free, ask the owner. Read the Windows clipboard with `Get-Clipboard`. Never write a real code, pairing code, key or installation id into a record.

- [ ] **Step 1: Run the scenarios.** Before each one put a known text on the clipboard.

| Scenario | Expected |
|---|---|
| Fresh profile, one OTP | the clipboard keeps the text; the page says off |
| Turn on with that code on the page | the clipboard keeps the text |
| New OTP, connector tab in front; then with another tab in front | the clipboard holds each code within seconds |
| Refresh codes twice, with other text copied in between | the newest code is on the clipboard again both times; one card |
| Three OTPs, Refresh | the clipboard holds the newest |
| One OTP on each phone, one after the other | both copied in order; the result names the second phone |
| Phone locked with `Unlocked only`, one OTP, Refresh | the clipboard keeps the text |
| Reload the page; restart Chrome | still on; the newest live code is copied after the reconnect |
| **Timed:** another tab in front for at least 10 minutes without DevTools attached; one OTP after minute 7 | the clipboard holds it; record start, arrival and copy times |
| Temporary copy of the extension without `clipboardWrite`, one OTP with another tab in front | the tab title and the page show the failure; both phones stay connected; the code is on its card. When this Chrome copies all the same, record that and force the failure as Task 6 does |
| Next OTP with the normal extension | copied, normal title |
| Turn off, one OTP, Refresh | the clipboard keeps the text; the code shows on the page |

- [ ] **Step 2: Scan** for each code and merchant: `chrome.storage.local`, `sync`, the diagnostics and the consoles of page and worker. Expected: no hit. `veles.settings.v1` holds the setting only.
- [ ] **Step 3: Restore** phone settings, listener access and test pairings, stop sharing, `homepc session end`. Record commit, phones, Android, Windows and Chrome versions and each result; a scenario that did not run is reported as not run.

### Task 10 (tasks.md 5.3): Chrome on macOS

- [ ] **Step 1: Run** `homepc --host mac status`. The Mac cannot be woken remotely: when it is away, ask the owner as `task-run`'s Park says.
- [ ] **Step 2: Repeat** with the signed test host that `native-bridge/host/scripts/macos-test-bundle.sh` builds, reading the clipboard with `pbpaste`: off by default, turn on, one push in the background, repeated Refresh, the timed run of Task 9, the forced failure, turn off.
- [ ] **Step 3: Restore** as in Task 9 and run `homepc --host mac session end`. State in the pull request that Gate B stays `OPEN` and that these runs do not fill its matrix.

## After the archive step

On the same branch, before the pull request is ready:

- create `docs/dev/specs/otp-automatic-copy.mdx` in the form of `docs/dev/specs/otp-chrome-history.mdx`, titled "OTP automatic copy", with the description "When Chrome copies a received code by itself, how the user controls it, and how a result is shown.";
- add `docs/dev/specs/otp-automatic-copy` after `otp-chrome-history` in `docs.json`;
- fill the `Purpose` of the main spec with that same sentence;
- `git add` the files, run `python3 docs/checks/check_site.py --root .` (expected: no finding for them), and commit `docs(docs): publish the automatic copy capability`.

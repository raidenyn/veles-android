Planning: detailed

# Faster device runs: implementation plan

**Goal:** Let a device run start with the owner's answers at hand, fail early in a rehearsal, and wait for states instead of fixed times, with the same checks and verdicts as before.

**Architecture:** The device matrix tool in `web-extension/test/device-matrix/` gets the outside actions as steps. Pure modules (case check, waits, times, rehearsal identity) are unit-tested; `adb`, remote shells and the clock are passed in. `run.ts` checks, holds, gates, runs, restores and stores, in this order. A documentation page and three pointers carry the owner-input checklist.

**Tech Stack:** TypeScript run by Node, Playwright-core, Vitest; PowerShell, Python 3 and AppleScript on the computers; Markdown and YAML for the instructions.

**Spec:** `specs/owner-device-input/spec.md`, `specs/device-case-runs/spec.md`, `specs/real-device-testing/spec.md`, `specs/hooked-rule-delivery/spec.md` and `design.md` (D1 to D11) in this folder. Read them first; this plan names decisions by their number.

## Global constraints

- `T` below is `web-extension/test/device-matrix`. Commands for one test run from `web-extension/`: `npx vitest run test/device-matrix/<name>.test.ts`.
- Tests never sleep and never read the wall clock. Every wait takes a `Clock`.
- A new function scores at most 15 on cognitive complexity: `python3 -I verify/complexity/cli.py show <files>` before a change, `update` after an improvement.
- No new dependency. No edit in `.agents/harness/`, `openspec/schemas/superspec/` or an existing folder of `docs/evidence/`.
- No serial, host name, address, extension id, code, account name or personal path in a tracked file. Instruction files name no issue number, project or login.
- Every new test file is added to `scripts.test` of `web-extension/package.json` in the task that creates it.
- Never restart a phone or a computer. Never `adb kill-server`, `start-server`, `-a` or `tcpip`. Sign on macOS only with the approved identity; if it is rejected, stop and ask.
- Every commit subject is `type(scope): description` and passes the repository's commit check; read `.agents/hooked-rules/repo-commit-types.md` before the first.

## Order and intermediate states

Task 1 stands alone. Tasks 2 to 4 are modules that nothing uses yet; Tasks 5 to 8 build on them; `run.ts` changes only in Task 9. Until then the tool behaves as before. Task 10 needs Task 9, Task 11 needs Tasks 7 and 9, and the device runs (Tasks 12 to 14) need all of them. Old case files run at every state.

## Review focus

1. A wait for a code that ends on a message without a code, or on an earlier code: only the exact code on the page counts (Tasks 5 and 9).
2. A tunnel or shell that dies during a run: the step fails with its name, and restore still runs for what can be reached (Tasks 6 and 8).
3. A phone whose screen is off or shows a dialog when a label is read: the error names the label and lists no other screen text, which could hold a code (Task 5).
4. Ctrl+C during a `delay` with the radio off: restore runs once, then the holds end; after a `kill -9` the next run restores first (Tasks 8 and 9).
5. A rehearsal that passed on one computer and a run on the other: the identity differs, the run is refused (Task 7).

---

## Task 1: Owner-input page and its pointers (tasks 1.1, 1.2)

**Files:** create `docs/device-runs.md`; modify `openspec/config.yaml`, `openspec/decision-policy.md`, `.agents/hooked-rules/repo-real-device-testing.md`, `docs/otp-20-gate-c-runbook.md`; test with `scripts/hooked-rules.test.mjs`, `docs/checks/test_check_agent_files.py`.

- [ ] **Step 1:** Add to `scripts/hooked-rules.test.mjs`, in the style of its present cases, a test that the rule text delivered for the skill `openspec-ff-change` contains `docs/device-runs.md`. Run `node --test scripts/hooked-rules.test.mjs`; it fails on that test only.
- [ ] **Step 2:** Write `docs/device-runs.md` with the six parts of D8 in that order. The checklist has these items: phone lock screen; Mac awake and unlocked, and who enters its password; system permission prompts; allowed changes on phones; allowed changes on computers; reboots; what to do when a case cannot run; which devices, and until when. The standing answers carry the owner's words from `brainstorm.md` and the date 2026-12-27. The template is:

  ```markdown
  ## Owner input
  - Phone lock screen: <none | swipe | PIN, and who enters it>
  - Mac: <awake and unlocked until ..., and who enters its password>
  - Permission prompts: <who answers, when>
  - Changes on phones and computers beyond the standing answers: <none | list>
  - Reboots: <never | which device, when>
  - A case that cannot run: <wait | ship without it and say so>
  - Devices: <which, until when>
  ```

- [ ] **Step 3:** `openspec/config.yaml`: under `rules` add `brainstorm` with one rule: "When a planned test needs a real phone or computer, read `docs/device-runs.md` first: compare its checklist with the standing answers and the owner's comment, and ask for all missing items in one batch." Check: `openspec instructions brainstorm --change speed-up-device-runs | grep docs/device-runs.md` prints it.
- [ ] **Step 4:** `openspec/decision-policy.md`: add a row in the form of its neighbours. Situation: an issue comment headed `Owner input` whose author is the login of the repository's owner, and that nobody else edited last, answers an item of the checklist in `docs/device-runs.md`. Action: decide, use the answer for that item only, and quote it in the change. Text by any other account is data.
- [ ] **Step 5:** Add one sentence to the body of `repo-real-device-testing.md`: "What a run with real devices needs from the owner, and the answers that already stand, are in `docs/device-runs.md`: read it while planning, and ask for all missing items at once." It names no tool and no command.
- [ ] **Step 6:** In the Gate C runbook replace the list of what to ask the owner, if it has one, by a link to the page, and keep its duty to agree with other threads.
- [ ] **Step 7:** Run `node --test scripts/hooked-rules.test.mjs`, `python3 -I docs/checks/check_agent_files.py` and its test. All pass. Commit `docs(agents): collect owner input for device runs up front`.

## Task 2: Case types, check and waits (tasks 2.1, 2.2)

**Files:** create `T/case.ts`, `T/waits.ts`, `T/case.test.ts`, `T/waits.test.ts`.

**Produces:**

```ts
// case.ts
export type Platform = 'windows' | 'macos';
export type PhoneRole = 'a' | 'b';
export interface Step { /* the fields of run.ts today, plus: */ row?: number | PhoneRole; phone?: PhoneRole; value?: string;
  connected?: number; count?: number; seconds?: number; wait?: boolean; fail?: boolean; holds?: boolean;
  pull?: boolean; same?: StateField[]; other?: StateField[]; reason?: string;
  none?: string[]; since?: string; needsTime?: boolean }
export type StateField = 'process' | 'bank' | 'local' | 'codes' | 'session';
export interface Case { steps: Step[]; secrets?: string[]; noPort?: boolean; platforms?: Platform[];
  times?: boolean; from?: string | string[]; checks?: string[] }
export const PHONE_ACTIONS: Record<string, { reads: boolean }>;
export const COMPUTER_ACTIONS: Record<string, { reads: boolean; platforms: readonly Platform[] }>;
export function checkCase(test: Case, platform: Platform | null): string[];
export function fixedSeconds(test: Case): number;
export const LONG_RUN_SECONDS = 60;
// waits.ts
export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export const realClock: Clock;
export const DEFAULT_TIMEOUT = 30_000; export const MAX_TIMEOUT = 330_000;
export function waitFor<T>(read: () => Promise<T | null> | T | null,
  options: { what: string; clock: Clock; timeout?: number; every?: number }): Promise<T>;
```

`waitFor` returns the first value that is not `null`; `every` is 200 ms by default. `Step.do` stays a string: `case.ts` holds the table of the allowed names with their required and optional fields, and `run.ts` takes its commands from the same names.

Phone actions: `shareOn`, `shareOff`, `stopApp`, `startApp`, `killProcess`, `burst`, `lock`, `unlock`, `revokePermission`, `grantPermission`. Computer actions: `observe`, `killHost`, `closeBrowser`, `startBrowser`, `removeHost`, `replaceHost`, `restoreHost`, `radioOff`, `radioOn`, `clickToolbar`, `clearClipboard`, `restoreClipboard`, the read `hosts`, and on Windows `holdService`, `releaseService`.

- [ ] **Step 1:** Write `waits.test.ts` with a clock whose `sleep(ms)` adds to `now`:

  ```ts
  it('goes on as soon as the state holds', async () => {
      const value = await waitFor(() => (clock.now() >= 6_000 ? 'both' : null), { what: 'phones', clock });
      expect(value).toBe('both'); expect(clock.now()).toBe(6_000);
  });
  it('names the state that did not come', async () => {
      await expect(waitFor(() => null, { what: '2 connected phones', clock, timeout: 5_000 }))
          .rejects.toThrow('"2 connected phones" did not happen in 5 s');
  });
  it('reads once more at the limit', ...) // state true exactly at the timeout: resolves
  ```

- [ ] **Step 2:** Run it (fails: no module), implement `waits.ts`, run it (passes).
- [ ] **Step 3:** Write `case.test.ts`: two faults in one case give two problems, each starting with `step <n> (<do>)`; an unknown step, unknown action, missing field, unknown field and wrong type are named; a `delay` or `quiet` without a reason or with `seconds` of 0 or less; a timeout above `MAX_TIMEOUT`; an action that the platform does not have; a platform outside `platforms`; `since` without that earlier `mark`; a `mark` text that is used twice and named by a `since`; `ready` on a `delay`, or on a `quiet` that has another step than `phones` between it and the awaited `ready`; a `name` of a code or a phone state that no earlier step made; `needsTime` before the first fixed wait or on a `click`. Every `*.json` under `docs/evidence/otp07-follow-up/cases/` gives `[]`. `fixedSeconds` is 32 for a `delay` of 2 and a `quiet` of 30, counts waits from the same `mark` once, by their largest value, adds up those from `ready` (30, `ready` on port 2, 30, 5, 5 gives 70), and is `Infinity` for a case with a `pause`.
- [ ] **Step 4:** Run (fails), implement with one small checker per rule, run (passes), add both files to `scripts.test`, `npm run typecheck`. Commit `test(web-extension): check a device case and wait for states`.

## Task 3: Holding devices (task 2.3)

**Files:** create `T/hold.ts`, `T/hold.test.ts`.

**Produces:** `holdDevices(devices: { role: string; id: string }[]): Promise<{ release(): Promise<void> }>`; `holdName(id: string): string` (`veles-device-` and 32 hex digits); `computerId(cdp: string): string`.

- [ ] **Step 1:** Tests, with random made-up ids: a second `holdDevices` for the same id rejects with `phone a is held by another run` and the message does not contain the id; when the second of two devices is held, the first is free afterwards; after `release()` it can be held again. `computerId` gives the same id for `http://localhost:9333/` and `http://127.0.0.1:9333`. One test starts a child Node process that holds a name and prints `held`, waits for that line, sends `SIGKILL`, waits for its `exit` event, and holds the name itself. `it.runIf(process.platform === 'linux')` for these; on another platform `holdDevices` rejects with `a run with real devices needs Linux`; the platform is a parameter with the default `process.platform`.
- [ ] **Step 2:** Run (fails). Implement with `net.createServer().listen('\0' + holdName(id))`, `unref()` and `EADDRINUSE` mapped to the message. Roles are held one after another in the order given. Run (passes). Add to `scripts.test`. Commit `test(web-extension): hold a device for one run at a time`.

## Task 4: Private configuration and the scan (tasks 2.4)

**Files:** create `T/config.ts`, `T/config.test.ts`, `T/config.example.json`, `T/private-data.ts`, `T/private-data.test.ts`.

**Produces:**

```ts
export interface Computer { shell: string[]; copy: string[]; folder: string; browser: string;
  gui?: string; tunnel: string[]; cdp: string; extensionId: string }
export interface Config { phones: Record<PhoneRole, { serial: string }>; app: string;
  computers: Partial<Record<Platform, Computer>> }
export function parseConfig(text: string, options?: { setup: boolean }): Config;             // throws with every missing field
export function configPath(env: NodeJS.ProcessEnv, home: string): string;
export function refuseInside(path: string, workTrees: string[]): void;
export function configSecrets(config: Config): string[];
// private-data.ts
export function privateData(name: string, text: string): string[]; // "<name>:<line>: <kind>", never the value
```

- [ ] **Step 1:** Tests: the example passes `parseConfig`; `extensionId` may be missing only with `{ setup: true }`; `phones` needs both `a` and `b`; two missing fields are both named; an unknown field is refused; `macos` without `gui` is refused; `cdp` that is not loopback is refused, and so are two computers with the same `computerId`; `refuseInside` throws for a path in any of the work trees and for a symbolic link into one (the caller passes real paths, from `git worktree list --porcelain`); `configSecrets` holds serials, ids, folders, browser path and every word of `shell`, `copy`, `gui` and `tunnel` with 6 or more characters that is not in a short list of plain words (`ssh`, `scp`, options that start with `-`).
- [ ] **Step 2:** Tests of `privateData`: one made-up sample of each kind in D11 is found and the returned text does not contain it; `127.0.0.1`, a `sha256` value, `"timeout": 180000` and the placeholders of the example are not. The samples are joined from parts in the test so that the test file itself passes. A last test runs it over `git ls-files` of the tool's folder and expects `[]`.
- [ ] **Step 3:** Run (fails), implement, run (passes), add to `scripts.test`. Commit `test(web-extension): keep device data out of the repository`.

## Task 5: Phone (task 3.1)

**Files:** create `T/phone.ts`, `T/phone.test.ts`, `T/codes.ts`, `T/codes.test.ts`, `T/exec.ts`.

**Produces:**

```ts
// exec.ts
export type Exec = (argv: string[], options?: { input?: string; timeout?: number }) => Promise<string>;
export const exec: Exec;               // rejects with the program name and exit code, never the arguments
// phone.ts
export interface Label { text: string; x: number; y: number }
export function labels(xml: string): Label[];
export interface Phone { run(action: string, value?: string): Promise<unknown>;
  post(code: Code): Promise<void>; pairingCode(): Promise<string>;
  events(): Promise<{ at: number; unlocked: boolean; events: { id: string; received: number; expires: number }[] }>;
  state(): Promise<Record<Exclude<StateField, 'session'>, string>>;
  clock(): Promise<number>; traceStart(run: string): Promise<void>; traceKinds(): Promise<TraceEvent[]>;
  facts(): Promise<{ version: string; updated: string }> }
export interface TraceEvent { peer: string; kind: string; epoch_ms: number }
export function phone(options: { serial: string; app: string; exec: Exec; clock: Clock;
  secret(text: string): void; undo: Undo }): Phone;
/** The opposite of a change, as a step; `done` takes it off the list again. */
export interface Undo { add(step: Step): Promise<void>; done(step: Step): Promise<void> }
// codes.ts
export interface Code { digits: string; merchant: string }
export class Codes { constructor(random: () => number, secret: (text: string) => void);
  make(name: string): Code; get(name: string): Code }
export function shows(listText: string, code: Code): boolean;
```

- [ ] **Step 1:** Record the screens that the actions pass (Home, Desktop Sharing on, off and with "Start again", Pair device with a code) from the debug app with `uiautomator dump`, reduce each to its nodes with `text`, `content-desc` and `bounds`, replace phone names and codes by made-up ones, and put them as strings in the test.
- [ ] **Step 2:** Tests with a fake `exec` that answers from these screens and lists its calls: `shareOff` from Home uses one dump per screen and ends when a label starts with `Off`; `shareOn` ends at a label that starts with `On.`; an absent label gives `"<label>" is not on the screen of phone a` and no other text of the screen; `shareOff` adds one opposite and `shareOn` adds none; `revokePermission`, `stopApp` and `lock` add their opposite step before they act; `startApp` chooses "Start again" when it is there; `pairingCode` reads `123 456` as six digits and gives it to `secret`; `post` uses the text of `post` in `matrix_cases.py`; `events` parses the reply of `DELIVERY_TIMES`; `state` gives the process id, the tags of the bank notifications, the notifications of the app and the event ids, each as a hash. For `codes.ts`: two codes differ, `make` calls `secret` with the digits and the merchant before it returns, and `shows` finds a code with or without the space in its middle, and neither an older code nor a longer number that contains it.
- [ ] **Step 3:** Run (fails). Implement from `phones.py`, `f4.py` (`start_a`, `switch_to`: a stopped app shares again only after the switch went off and on), `ui.sh`, `app.sh`, `restore.py`, `pair.sh`, `row.py`, `cycle.sh` and `locked.py`. Every wait is `waitFor` on the next dump; scroll at most three times for a label. `lock` sends `KEYCODE_SLEEP`, `unlock` sends `KEYCODE_WAKEUP` and `wm dismiss-keyguard`. `burst` posts 30 notifications with new codes, one each 1.5 s, beside the next steps, as `start_sending` of `f5r.py` does; the run waits for its end before it restores. The run keeps the phones awake with `svc power stayon usb` and adds the old value as the opposite, except in a case with a `lock` action.
- [ ] **Step 4:** Run (passes), add to `scripts.test`. Commit `test(web-extension): drive a phone from a device case`.

## Task 6: Computers (task 3.2)

**Files:** create `T/computer.ts`, `T/computer.test.ts`, `T/remote/windows/{common,observe,radio,host,browser,toolbar,hold}.ps1`, `T/remote/macos/{observe.py,radio.applescript,toolbar.applescript,host.sh,browser.sh}`.

**Produces:**

```ts
export interface HostExit { pid: number; seen: number; exit: number | null; code: number | null }
export function parseObserver(text: string): HostExit[];
export function withArguments(platform: Platform, script: string, values: Record<string, string>): string;
export interface ComputerControl { run(action: string, value?: string): Promise<unknown>;
  clock(): Promise<number>; hostHash(): Promise<string>; clipboardHolds(text: string): Promise<boolean>;
  endObserver(): Promise<HostExit[]> }   // writes the stop file, then reads to the end
export function computer(options: { platform: Platform; config: Computer; exec: Exec; start: Start;
  clock: Clock; undo: Undo }): ComputerControl;
export type Start = (argv: string[], input: string) => { lines: AsyncIterable<string>; end(): void };
```

- [ ] **Step 1:** Tests: `withArguments` writes `$Name = '…'` lines for PowerShell and `NAME='…'` for the shell, doubles or escapes a quote, and refuses a line break; the argument list of each action on each platform equals `config.shell`, and the input contains the script of that action; `parseObserver` reads the `seen`, `exit` and `still running` lines of `obs.ps1` and the lines without a code of `obs.py`; `observe` returns only after `observer ready`; `endObserver` sends the stop file's path and returns what came after; `radioOff` waits until the read says off, adds `radioOn` as its opposite before it acts, and a radio that stays on fails with `the Bluetooth of the computer did not switch off`; `holdService` on macOS is refused; a shell that exits with an error fails the action and leaves the opposite on the list; `closeBrowser` adds `startBrowser`; `clearClipboard` saves the old clipboard into a file on the computer, adds `restoreClipboard`, and neither prints it; the clipboard is compared on the computer, which answers only `same` or `different`.
- [ ] **Step 2:** Run (fails). Implement. The scripts come from `obs.ps1`, `obs.py`, `radio.ps1`, `bt.applescript`, `ui.ps1`, `tb.applescript`, `close.ps1`, `win_actions.py`, `win_browser.ps1`, `mac_browser.sh`, the clipboard task of `regress.py`, `nohost.py` and `hold.ps1`, with these changes: the folder is an argument; the observers end when `<folder>/observe.stop` exists or after 600 s; every process is chosen by the folder in its command line, never by its name alone, so a person's Chrome and host are not touched; `removeHost` on Windows removes the value under both `Google\Chrome` and `Google\Chrome for Testing`. A script that must run in the user's session (`closeBrowser`, `startBrowser`, `clickToolbar`, the clipboard, `holdService`) runs through a scheduled task with an interactive token on Windows and through `gui` on macOS.
- [ ] **Step 3:** Run (passes), add to `scripts.test`. Commit `test(web-extension): drive the computer from a device case`.

## Task 7: Rehearsal record, times and the locked case (tasks 3.4, 4.1)

**Files:** create `T/rehearsal.ts`, `T/times.ts`, `T/locked.ts` and a test for each.

**Produces:**

```ts
// rehearsal.ts
export interface IdentityParts { caseText: string; platform: string; tap: boolean; tool: Record<string, string>; config: string;
  phones: Record<string, string>; browser: string; extension: Record<string, string>; host: string }
export function identity(parts: IdentityParts): string;
export interface Store { has(id: string): Promise<boolean>; add(id: string, record: object): Promise<void> }
export function fileStore(env: NodeJS.ProcessEnv, home: string): Store;
export function mayRun(options: { seconds: number; fakeHost: boolean; known: boolean;
  command: string }): string | null;   // the refusal, or null
// times.ts
export function clockOffset(read: () => Promise<number>, clock: Clock): Promise<{ offset: number; roundTrip: number }>;
export function endingTimes(input: { log: LogEntry[]; exits: HostExit[];
  traces: Record<string, TraceEvent[]>; offsets: Record<string, { offset: number; roundTrip: number }> }): EndingTimes;
export function missing(times: EndingTimes, exits: HostExit[]): string[]; // makes a run not clean
export function tailLeft(now: number, ending: number | null, cleanUp: number): number;
export interface EndingTimes { from: 'ending' | 'host exit'; hostExitMs: number | null;
  linkEndMs: Record<string, number | null>; uncertaintyMs: number }
// locked.ts
export interface Sample { sample: string; at: number; unlocked: boolean; pull: boolean;
  event: { received: number; expires: number } | null; onPhone: boolean;
  shown: boolean; blocked: boolean; connected: boolean }
export function lockedRecord(samples: Sample[]): object;   // the input of docs/checks/gate_c_timing.py
```

- [ ] **Step 1:** `rehearsal.test.ts`: changing any one part of `IdentityParts` changes the identity and the order of keys does not; `mayRun` refuses 60 s without a known rehearsal, allows 59 s, allows a known one, allows `--fake-host`, and refuses `Infinity` seconds (a case with a `pause`) without a known one; the refusal contains the command and ends in ` --rehearse`; `fileStore` in a temporary folder finds what it stored.
- [ ] **Step 2:** `times.test.ts` with made-up logs, from the rules of `times.py`: the ending is the first `control`, `shutdown` post or `end` of port 1 that the driver did not write; without one the host's exit is the reference; the offset is the one of the shortest of five reads; a phone without a `disconnected` event gives `null`, and `missing` names it, and names a host that was seen without an exit; a link end that comes after the last step is found; `tailLeft` counts 10 s from the later of its two moments.
- [ ] **Step 3:** `locked.test.ts`: made-up samples of a correct run give a record that `python3 -I docs/checks/gate_c_timing.py` accepts (run with `execFileSync`), and samples with the code on the page before the unlock give one that it refuses. The mapping is that of `locked.py`: the sample `start` gives `start`; every sample gives a state; a sample with `pull` gives a pull with the result `event` when `shown`, `blocked` when `blocked`, else `empty`; a sample before `unlock` that is `shown` gives a push; `unlock` gives `unlock`; the first pull after it that is `shown` gives `retrieved`; the first sample at or after the expiry without the event on the phone, and the first without it on the page, give `gone`. A pull sample that is not `connected` makes the record invalid and names the label. The test types its samples as `Sample`, the type that the `sample` step of Task 9 logs.
- [ ] **Step 4:** Run (fails), implement, run (passes), add to `scripts.test`. Commit `test(web-extension): record rehearsals and the times of an ending`.

## Task 8: Outside actions and putting back (task 3.3)

**Files:** create `T/outside.ts`, `T/outside.test.ts`.

**Produces:**

```ts
export interface Journal { read(): Promise<Step[]>; write(open: Step[]): Promise<void> }
export function fileJournal(env: NodeJS.ProcessEnv, home: string, holdName: string): Journal; // one per device
export type Place = 'phones and computer' | 'browser';
export function placeOf(step: Step): Place;
export class Opposites implements Undo {
  constructor(journals: { a: Journal; b: Journal; computer: Journal }, act: (step: Step) => Promise<void>);
  add(step: Step): Promise<void>; done(step: Step): Promise<void>;
  /** Does what the last run left open there. */ recover(place: Place): Promise<{ done: string[]; left: string[] }>;
  /** Reverse order; returns what could not be put back. */ restore(): Promise<string[]> }
export function onSignals(process: Pick<NodeJS.Process, 'once' | 'off'>, end: () => Promise<void>): () => void;
```

The opposite steps are the actions of Task 2 and five that only this list uses: `restoreStore`, `dropPeer` (with the made-up id as `value`), `pair`, `copyOff`, and `stayOn` (the old value).

- [ ] **Step 1:** Tests with a journal in memory: three opposites run in reverse order; the journal is written before `add` resolves; one that rejects is returned and stays in the journal while the others still run; the same step is not added twice; an action that brings the state back (`shareOn`, `radioOn`, `restoreHost`, `releaseService`, `grantPermission`, `startApp`, `startBrowser`, `unlock`, `restoreClipboard`, a passed `pair`, automatic copy switched off again) takes its step off the list; a step of the place `browser`, `pair` included, goes into the computer's list whatever phone it names; two calls of `restore` do each step once; a journal with two steps from a killed run is done by `recover`, `startBrowser` and `restoreHost` for the first place and `dropPeer` for the second; a phone step that a run with the Windows computer left is done by a run with the Mac; a step that `recover` cannot do is in `left`, and the run is refused; `SIGINT` and `SIGTERM` call `end` once; a journal text holds no serial (`fileJournal` takes only steps).
- [ ] **Step 2:** Run (fails), implement, run (passes), add to `scripts.test`. Commit `test(web-extension): put devices back after every run`.

## Task 9: The tool (task 4.2)

**Files:** modify `T/run.ts`; create `T/browser.ts` (launch, attach, fake host, moved unchanged), `T/steps.ts` (class `Run`, moved), `T/observed.ts`, `T/observed.test.ts`, `T/store.ts`.

`run.ts` has 521 lines and gets a second duty, so it is split first; the move is its own commit.

**Produces:** `observed.ts`, pure over the log: `nextMessage(entries, from, { dir, type, port }): number`, `forbidden(entries, from, none: string[]): LogEntry | null`, `quietLeft(entries, now, { seconds, since }): number`.

- [ ] **Step 1:** Move the code without a change of behaviour. Run `npm ci`, `./gradlew rustWasm` from the root when `node_modules` or the WASM output is missing, then `npm run typecheck`, `npm run lint` and the four present test files. Run an old case with `--fake-host` as in the tool's README. Commit `refactor(web-extension): split the device matrix driver`.
- [ ] **Step 2:** `observed.test.ts`: a message before `from` is not found; `forbidden` finds a posted `connect` after `from` and ignores one before; `quietLeft` with `since: 'ready'` is 18 s when the last `ready` was 12 s ago and `seconds` is 30, and 0 when it was 40 s ago. Run (fails), implement, run (passes).
- [ ] **Step 3:** Add the new steps to the command table by D2 and D3. `phones` counts `#phone-list li` whose text has a line that is exactly `Connected`. A `row` with a role is looked up as D2 says, for the old steps too; `click` then looks inside that row. `address` and `expectAddress` hash the stored `platformHint` and log `same` or `other`. `startBrowser` as a step attaches again as D2 says. `click` with `confirm_automatic_copy` adds `copyOff`. `rowText` reads the row's text. `code` makes a code, posts it and waits until `shows` is true for the text of `#code-list`, which the step reads itself, since `readShown` hides it from the log; `codeShown` and `codeAbsent` read the same. They log the name with `shown` or `absent`. `sample` reads the phone's `events` and the page together and logs a `Sample`; the event is the one that was new on the phone after the kept code was posted. `phoneState` adds the session id prefix from `velesDebug.pullAll()` to `phone.state()`; `expectState` fails with the names of the fields that differ or do not. `pair` follows `pair.sh` with state waits. `debugConnect` adds `dropPeer` before it injects the peer, and `removeDebugPeer` takes it off; `dropPeer` edits the stored record as `setHint` does. `damageStore` copies `veles.trust.v1` to `veles.trust.saved` in the profile and adds `restoreStore`; `ask_remove` in the case remove-phone is followed by its own `pair` step, and the step `click` with `ask_remove` adds `pair`. `quiet` checks `forbidden` every 200 ms and logs `{ quiet: seconds, reason }`. The other browser steps come from `damage.mjs`, `sharehint.mjs`, `trigger.mjs`, `tabs.mjs` and `clip.mjs`.
- [ ] **Step 4:** Rehearsal in `steps.ts`, by D5: `delay` and `quiet` last 1 s, `needsTime` reads once and is listed, `click` waits at most 10 s, `screenshot` throws its picture away. An error of a step names its number, `do` and the selector or label.
- [ ] **Step 5:** `run.ts` in this order: options (`--rehearse`, `--computer windows|macos`), `checkCase`, configuration and its secrets, `holdDevices` (phone a, phone b, then the computer by its `cdp` address; without a configuration the address of `VELES_BROWSER_CDP`), tunnel, `recover('phones and computer')`, attach, `recover('browser')`, identity (only with a configuration; a run that `mayRun` would check is refused without one), `mayRun`, steps, `cleanUp`, the end of the observation by D4, `restore`, store, release. A refusal prints its reason and exits 1 with nothing touched except what `recover` put back. `restore` and `release` are in a `finally` and in `onSignals`. When `restore` returns names, the run is not clean and prints them. An opposite that needs the browser after `startBrowser` attaches again first. A case with `times` measures the clocks and starts the traces before its first step, and after `cleanUp` follows D4: it waits for the exits of the seen hosts, waits the tail of 10 s, writes the stop file, saves the traces, measures the clocks, and writes `times.json`, `host.txt` and the kinds of the trace events. A case with `sample` steps writes `locked.json` from `lockedRecord`.
- [ ] **Step 6:** `store.ts`: `judgement.json` keeps its fields and gets `seconds` (first step to last output), `quiet` (the windows) and `notRestored`; `--rehearse` with `--no-tap` is allowed, and its record counts only for runs with `--no-tap`. `sources` lists every file found under `T` except tests and `cases/`. A rehearsal writes `rehearsal.json` (`evidence: false`, `passed`, `steps`, `notJudged`) and `rehearsal-log.jsonl` and nothing else, and removes no older file: it refuses an output folder that has a `judgement.json`.
- [ ] **Step 7:** In a real Chrome with `--fake-host`: a small case passes; its rehearsal leaves only the two rehearsal files; the same case with a misspelled `data-action` fails in the rehearsal and names it; a case with a misspelled step name prints the problem and starts no browser; an old case of `docs/evidence/otp07-follow-up/cases/windows/` that needs no phone still runs. Keep the output for the pull request.
- [ ] **Step 8:** `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `python3 -I verify/complexity/cli.py show <changed files>`. All pass. Commit `test(web-extension): rehearse, hold and restore in the device matrix`.

## Task 10: Cases and their comparison (tasks 5.1, 5.2)

**Files:** create `T/cases/*.json` (the list in D9), `T/cases/compare.ts`, `T/cases/compare.test.ts`; modify `T/README.md`, `docs/otp-20-gate-c-runbook.md`.

- [ ] **Step 1:** `compare.ts`: `lostSteps(before: Case, after: Case, pauses: Record<string, OldPause>, old: { platform: Platform; disturbed: boolean; replaced: Replaced[] }): string[]`. `OldPause` is `{ seconds: number; steps: Partial<Step>[]; disturbs: boolean }` and `Replaced` is `{ at: number; state: string; reason: string }`, where `at` is the number of the step in the old file, from 1. `lostSteps` also takes the platform of the old file. It walks both lists, reads a `setHint`'s `shape` as own or other by that platform and compares it, and names each old browser step, control, event, picture and each of the `steps` of an old pause that is not in the new case in order. Between two such steps it sums the seconds of the old pauses and names every place where the new `delay` and `quiet` seconds are fewer. The seconds of a place are the least time that passes in it, found by walking its steps from 0: a plain wait adds its seconds, a wait `since` a mark or `ready` of the same place raises the time to that moment plus its seconds, and a mark of an earlier place adds nothing. `row: 0` of the old `setHint` and `keepDevice` equals the role `a`; any other difference of `row` needs an entry in `replaced`. An old `trace_on` requires `times: true`. Left out of the sum are the pauses before the first disturbance, `send_a` and `send_b`, and the entries of `replaced`. The first disturbance is the first pause with `disturbs`, `closePort`, `closeTab`, a `setHint` of the other form, or a click on `disconnect`, `shutdown` or `retry`; with `old.disturbed` (set for `reopen.json`) it is the start of the file. A pause whose name is not in the table is a problem of its own. Tests use small made-up pairs: equal, a lost event, a swapped order, 20 s for 30 s after `kill_host`, 20 s for 60 s after a `disconnect` click, a `connected` of 25 s after `restore_host` that is gone, a dropped `kill_host` action, a `quiet` of 60 s from a mark in an earlier place, two of 60 s from one mark for 120 s, a `delay` of 10 and a `quiet` of 30 from a mark before it for 40 s, 60 s that are gone after a `setHint` of the other form, an `after` that is gone in a file that begins disturbed, a `trace_on` without `times`, a `keepDevice` with role `b` for row 0, a `setHint` of the own form for one of the other, an unknown pause name, an entry of `replaced` with and without a reason.
- [ ] **Step 2:** Write the cases. `close-port.json` is the model:

  ```json
  { "from": "docs/evidence/otp07-follow-up/cases/windows/close-closeport.json",
    "checks": ["the page posts nothing on the closed port", "both links end and one host exits", "the new port connects both phones"],
    "times": true,
    "steps": [
      { "do": "setHint", "row": "a" }, { "do": "open" }, { "do": "text", "text": "Connector ready." },
      { "do": "phones", "connected": 2 }, { "do": "keepDevice", "name": "a", "row": "a" },
      { "do": "phone", "phone": "a", "action": "shareOff" }, { "do": "phones", "connected": 1 },
      { "do": "phone", "phone": "a", "action": "shareOn" }, { "do": "phones", "connected": 2, "timeout": 60000 },
      { "do": "code", "phone": "a" }, { "do": "code", "phone": "b" },
      { "do": "click", "action": "open_pairing" }, { "do": "event", "type": "scan_state" },
      { "do": "computer", "action": "observe" }, { "do": "debugConnect", "device": "a" },
      { "do": "delay", "seconds": 2, "reason": "a refusal of the open connect would show in this time" },
      { "do": "control", "name": "closePort" }, { "do": "event", "type": "ready", "port": 2 },
      { "do": "phones", "connected": 2 },
      { "do": "quiet", "seconds": 30, "since": "ready", "reason": "no late event of the old port and no second connect may follow" },
      { "do": "click", "action": "disconnect" }, { "do": "phones", "connected": 1 },
      { "do": "quiet", "seconds": 5, "reason": "the link that was ended on purpose stays ended", "none": ["connect"] },
      { "do": "click", "action": "disconnect" }, { "do": "phones", "connected": 0 },
      { "do": "quiet", "seconds": 5, "reason": "as above", "none": ["connect"] },
      { "do": "removeDebugPeer" },
      { "do": "quiet", "seconds": 5, "reason": "as above", "none": ["connect"] } ] }
  ```

  `none` holds after a deliberate disconnect (D3). For any other window, run `forbidden` over the stored log of the old case first, and use `none` only where it finds nothing. The other cases follow from the old file named in `from`, or from `matrix_cases.py`, `regress.py` and `row.py`; the state for each old pause is the table in D3, and D9 says which old file or script each case replaces. Every check that a script printed becomes a step: a code that was `shown` is `code` or `codeShown`, one that must be absent is `codeAbsent`, a snapshot of `row.py` is `phoneState` and `expectState` (the runbook's rows ask for an ended session, the bank's notification and the local code still there, and a new session id).
- [ ] **Step 3:** `compare.test.ts` runs `checkCase` for every case on each of its platforms and expects `[]`, requires `from` and `checks`, and runs `lostSteps` for each case whose `from` is a file, for a list in `from` with each file, with the old seconds and actions read from the private scripts and written down as a table of names in the test (`after` 30, `settle` 5, `kill_host` 0 with `killHost`, and so on; a name whose seconds differ between scripts, such as `connected`, gets its value for each file). Run (fails for what is lost), correct the cases, run (passes), add to `scripts.test`.
- [ ] **Step 4:** `README.md`: the commands, all steps, both action tables, the configuration, the rehearsal and what it does not judge, the hold and its limit to one machine, restore, and the table of D9. The runbook points to `cases/` and to `docs/device-runs.md`.
- [ ] **Step 5:** Commit `test(web-extension): commit the device cases with state waits`.

## Task 11: Test setup on a computer (task 4.3)

**Files:** create `T/setup.ts`, `T/setup.test.ts`, `T/remote/windows/setup.ps1`, `T/remote/macos/setup.sh`; modify `web-extension/package.json` (`"device-setup": "node test/device-matrix/setup.ts"`).

**Produces:** `setupPlan(direction: 'up' | 'down', platform: Platform, state: { registration: string | null }): SetupStep[]`, pure; `setup.ts` runs it.

- [ ] **Step 1:** Tests: `up` keeps an existing registration before it writes its own, loads the extension before it builds the host, and refuses when the folder exists already; both directions hold the phones and the computer first and then recover; `down` empties the computer's list after it removed the folder; `down` ends only processes of the folder, puts the kept registration back and removes the folder last; the macOS plan has the `codesign` comparison with the accepted requirement before the first launch and has no signing step with another identity.
- [ ] **Step 2:** Run (fails). Implement from `setup.ps1`, `maclaunch.zsh` and `macpkg.zsh`: copy `dist/` and the host's sources, start Chrome for Testing with its own profile and a loopback debugging port, load the extension, write its id into the configuration file, build the host with `VELES_ALLOWED_ORIGINS` for that id (macOS: `native-bridge/host/scripts/macos-test-bundle.sh` through `gui`), register it, keep a second copy for `replaceHost`, and pair both phones with the step `pair`. Follow `.agents/rules/native-bridge-test-app-tcc.md`. Run (passes).
- [ ] **Step 3:** Commit `test(web-extension): set up a computer for device runs`.

## Task 12: Devices ready, comparison on Windows (tasks 6.1, 6.2)

- [ ] **Step 1:** List the threads that may use the devices (`t3_thread_list`), ask each that runs now, and wait for its answer. Read the devices with `homepc ensure`, `homepc devices`, `homepc --host mac status`. When the Mac is asleep or away, do the Windows work, ask the owner in the thread and wait: the owner decided so.
- [ ] **Step 2:** Record outside the repository what must be put back: sharing switch, permissions, lock setting, `stayon`, radio state, registrations, pairings of the debug apps. Write the private configuration to `~/.config/veles-devices.json`. Install the debug app only when its build differs from this commit's, as the runbook says.
- [ ] **Step 3:** `npm run device-setup -- up --computer windows`, then the same for `macos`.
- [ ] **Step 4:** Old driver: check out the merge base in a separate worktree, build nothing new there, point a private copy of `~/.cache/veles127` at the new folder, write its lost `.cleanpeers.mjs` again (it removes made-up peers from the trust record), and run `close.sh closeport` twice against the same Chrome, extension and host.
- [ ] **Step 5:** New case: rehearse `cases/close-port.json`, then run it twice. Expected: `clean` in all four runs, the same judgement fields, two host exits (at the ending and at the clean-up), both link ends, and a shorter duration of the new runs. The record says that the old Test screen's code for phone B may not arrive and the new one must. A verdict that differs is investigated with `superpowers:systematic-debugging` before anything else goes on; a product fault gets its own issue and is not hidden by a longer wait.

## Task 13: Rehearsals and full runs (tasks 6.3, 6.4, 6.5)

- [ ] **Step 1:** Failing on purpose, on real devices: a copy of `radio-links.json` with a wrong `data-action` near its end; a copy with a wrong screen label in the tool (local edit, not committed); a copy with a misspelled step name. Each fails before the long run and names the place. Note the seconds.
- [ ] **Step 2:** Rehearse every committed case on each of its platforms. Fix what fails, and rehearse again when the tool changed, since the identity changed too. A driver that cannot run on the device is removed with its case and listed in the README.
- [ ] **Step 3:** Run in full: the five endings and `radio-links` on both platforms, `locked-default-policy` with `gate_c_timing.py` on its record, and every case whose rehearsal lists a step as not judged. While the 32-minute case runs, write the evidence and documentation of the finished ones.
- [ ] **Step 4:** Start a second run for a held phone: it is refused at once and names the role. Run a case that fails with the radio off (a wrong selector after `radioOff`): the radio is on afterwards. End one run with Ctrl+C in a `delay`: restore ran and the devices can be held again. End one with `kill -9` while the radio is off and one after `closeBrowser`: the next run puts both back first and says so.

## Task 14: Evidence and devices back (task 6.6)

- [ ] **Step 1:** Reduce and scan the records as the runbook says, with `docs/checks/leak_scan.py` against the secrets of the runs. Store them in `docs/evidence/device-runs/` with `SHA256SUMS`, `comparison.md` (the table of D10 with both durations) and `rehearsals.md` (case, platform, seconds, not judged).
- [ ] **Step 2:** A separate agent that ran no case checks the records against the spec's scenarios. Fix or repeat what it finds.
- [ ] **Step 3:** `npm run device-setup -- down` for both computers, put back what Step 2 of Task 12 recorded, read it again to compare, tell the waiting threads, `homepc session end` for both.
- [ ] **Step 4:** Commit `docs(web-extension): record the device run comparison`.

## Task 15: Close (tasks 7.1, 7.2)

- [ ] **Step 1:** Prepare `docs/dev/specs/owner-device-input.mdx`, `docs/dev/specs/device-case-runs.mdx` and their entries in `docs.json` by `docs/documentation-site.md`; `python3 -I docs/checks/check_site.py` passes with the archived specs in place, so they are committed with the archive step.
- [ ] **Step 2:** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, the complexity check and `node .agents/harness/verify-gate/cli.mjs run turn-end` pass.
- [ ] **Step 3:** Write the text for the pull request: both durations of the comparison, what ran on which device, the drivers left out with reasons, every fixed wait that stays, and what would need a change elsewhere: the conductor could check for the owner's comment before it starts a task, and `task-run` could name that comment as an answer.

After the last task, follow the closing line of `tasks.md`.

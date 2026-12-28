Planning: detailed

# Affected device checks Implementation Plan

> **For agentic workers:** Execution is direct (see `brainstorm.md`, "Work decisions"): use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax. The boxes of `tasks.md` are the tracked ones.

**Goal:** A change that touches the contract with real devices is checked on them in 5 minutes or less, with the cases chosen by a command.

**Architecture:** The device matrix tool gets a pure module that maps changed files to cases, a session that hands an open page from one case to the next, and an identity of a rehearsal made from the files that a case uses. The Android debug build gets an in-memory shorter lifetime of a code, in its own source set.

**Tech Stack:** TypeScript run by Node (type stripping, Node 22 or later), Playwright core over CDP, vitest; Kotlin with JUnit; Python 3.8 with unittest.

**Spec:** `openspec/changes/affected-device-checks/specs/` and `design.md` (decisions D1 to D9). Read both before a task.

## Global Constraints

- Unit tests never sleep and never read the wall clock. Inject a clock.
- Each new function scores at most 15: `python3 -I verify/complexity/cli.py show <files>` before a change, `... update` after a split or rename. `case.ts` `fixedSeconds`, `computer.ts` `parseObserver`, `device-steps.ts` `quiet` and `run.ts` `execute` are close to the limit.
- A new test file of the extension goes into `scripts.test` of `web-extension/package.json`.
- No new dependency. No issue number, project or login in an instruction, skill or configuration file; `coverage.json` keeps its `fault` numbers.
- No serial, host name, address, fingerprint, code, key or personal path in the repository or in printed text.
- The `node` of the tool strips types only: no `enum`, no `namespace`, no parameter properties; imports of files end in `.ts`, and type-only imports say `type`.
- Never edit `.agents/harness/`, never create or change a signing key, never uninstall the app or delete its data. No reboot.
- Commits: `type(scope): description`, at most 100 characters. The device tool and the debug build are not shipped, so no commit and not the title of the pull request says `feat` or `fix`: these types would raise a version. The title is `test: run only the affected device cases, in one session`.
- `web-extension/node_modules` does not exist in a new worktree: run `npm ci` in `web-extension/` first.

Commands used below, from the repository root unless a step says otherwise:
- **EXT** `<files>`: `cd web-extension && npx vitest run <files>`
- **AND** `<class>`: `cd android && ./gradlew :app:testDebugUnitTest --tests '<class>'`
- **PY**: `python3 -m unittest discover -s docs/checks -p 'test_gate_c_timing.py' -v`

## Review Focus

- A file moved out of a contract folder: both its old and its new place count (Task 11).
- The page is closed by hand between two cases: no hand-over, the next case starts fresh (Task 7).
- Ctrl+C during the second of three cases: everything is put back, the third is `not run`, no record of the first looks clean (Task 8).
- Two case files with the same name in different folders: refused before a device is touched (Task 8).
- The app process dies while a short lifetime is set: the opposite still succeeds, since setting 600 on a fresh process is accepted (Task 9).

## Order and intermediate states

Tasks 1 and 2 (Android) and 3 to 12 (tool) do not depend on each other. Within the tool: 3 and 4 move code without a change of behaviour and are commits of their own; 5 needs both; 6 to 8 build the session in order; 9 needs 2, 4 and 5; 11 needs the case files of 9 and 10; 12 needs 11. Task 13 needs all of them, Task 14 a device build of Tasks 1 to 13. After each task the extension's tests and lint pass, and a call with one case works as before.

---

## Task 1: A lifetime per event (tasks.md 1.1)

**Files:**
- Modify: `android/app/src/main/java/me/nagaev/veles/delivery/OtpEventBuffer.kt`, `DesktopDeliveryCoordinator.kt`
- Test: `android/app/src/test/java/me/nagaev/veles/delivery/OtpEventBufferTest.kt`

**Interfaces:**
- Produces: `internal class OtpEventBuffer(clock: DeliveryClock, lifetimeMillis: () -> Long = { LIFETIME_MILLIS }, newId: () -> String)`. `LIFETIME_MILLIS` stays `600_000L` in this file; `PhoneLimitsTest` checks it.

- [ ] **Step 1: Write the failing tests.** The buffer of these tests is `OtpEventBuffer(clock, { lifetime }) { "id${++ids}" }` with `var lifetime = LIFETIME_MILLIS`.

```kotlin
@Test fun `a later short lifetime ends first and moves no earlier expiry`() {
    offer(1)
    lifetime = 30_000
    offer(2)
    assertEquals(listOf(600, 30), buffer.live().map { it.remainingLifetimeSeconds })
    assertEquals(29_001L, buffer.millisToNextExpiry())
    clock.elapsed = 29_001
    assertEquals(listOf("code1"), codes())
    assertEquals(listOf(600_000L), buffer.times().map { it.expiresAtMillis })
}

@Test fun `no lifetime is longer than ten minutes`() {
    lifetime = 601_000
    offer(1)
    assertEquals(600, buffer.live().single().remainingLifetimeSeconds)
}
```

- [ ] **Step 2: Run** AND `me.nagaev.veles.delivery.OtpEventBufferTest`. Expected: does not compile, no parameter `lifetimeMillis`.
- [ ] **Step 3: Implement.** `Entry` gets `lifetime: Long`, set in `offer` to `lifetimeMillis().coerceIn(MIN_REMAINING_MILLIS, LIFETIME_MILLIS)`. `times()` uses it. `millisToNextExpiry()` takes the smallest remaining time of all entries. The text of the class says that a debug build can shorten the lifetime of new events.
- [ ] **Step 4: Run** AND `me.nagaev.veles.delivery.*`. Expected: PASS, the old tests unchanged.
- [ ] **Step 5: Commit** `refactor(android): keep a lifetime per buffered event`.

## Task 2: The switch in the debug build only (tasks.md 1.2)

**Files:**
- Create: `android/app/src/release/java/me/nagaev/veles/delivery/EventLifetime.kt`, `android/app/src/debug/java/me/nagaev/veles/delivery/EventLifetime.kt`
- Modify: `DesktopDeliveryCoordinator.kt`, `android/app/src/debug/java/me/nagaev/veles/debugprobe/DeliveryDebugReceiver.kt`, `android/app/src/debug/AndroidManifest.xml`, `android/app/build.gradle.kts` (`releaseHookForbidden`)
- Test: `android/app/src/testDebug/java/me/nagaev/veles/debugprobe/DeliveryCommandsTest.kt`, `android/app/src/testDebug/java/me/nagaev/veles/debugpairing/ReleaseGuardStringsTest.kt`

**Interfaces:**
- Release: `internal fun eventLifetimeMillis(): Long = LIFETIME_MILLIS`, with nothing else in the file.
- Debug: `internal object ShortLifetime { const val REPLY = "VelesLifetime"; fun set(seconds: Int): Boolean; fun millis(): Long }` with a `@Volatile` value that starts at `LIFETIME_MILLIS`; `internal fun eventLifetimeMillis(): Long = ShortLifetime.millis()`. `set` accepts 5 to 600 and returns false otherwise.
- The coordinator builds `OtpEventBuffer(clock, ::eventLifetimeMillis) { ... }`.
- `DeliveryCommands.setLifetime(seconds: String?)`, with the answers `VelesLifetime seconds=<n>` and `VelesLifetime refused`. Action `me.nagaev.veles.debug.DELIVERY_LIFETIME`, extra `seconds` (text), added to the manifest beside `DELIVERY_TIMES`.

- [ ] **Step 1: Write the failing tests** in `DeliveryCommandsTest`; an `@After` sets the lifetime back to 600.

```kotlin
@Test fun `a short lifetime holds for new events only`() = runTest {
    // offer one, setLifetime("30"), offer another
    assertEquals("VelesLifetime seconds=30", results.last())
    // the events of times(): the first expires 600_000 after its receipt, the second 30_000
}

@Test fun `other lifetimes are refused and change nothing`() = runTest {
    for (value in listOf(null, "", "4", "601", "-30", "30.5", "x")) {
        commands.setLifetime(value)
        assertEquals("VelesLifetime refused", results.last())
        assertEquals(LIFETIME_MILLIS, ShortLifetime.millis())
    }
}
```

In `ReleaseGuardStringsTest`:

```kotlin
@Test fun the_short_lifetime_is_forbidden_in_release() {
    assertTrue("\"${ShortLifetime.REPLY}\"" in releaseHookForbidden())
    val release = firstExisting(
        "src/release/java/me/nagaev/veles/delivery/EventLifetime.kt",
        "app/src/release/java/me/nagaev/veles/delivery/EventLifetime.kt",
    ).readText()
    val code = release.lines().filterNot { it.isBlank() || it.startsWith("package ") || it.trim().startsWith("/*") || it.trim().startsWith("*") }
    assertEquals(listOf("internal fun eventLifetimeMillis(): Long = LIFETIME_MILLIS"), code)
}
```

`ShortLifetime` is `internal`; the test is in the same module, so it can read it.

- [ ] **Step 2: Run** AND `me.nagaev.veles.debug*`. Expected: does not compile.
- [ ] **Step 3: Implement** the interfaces above. The reply texts are built from `ShortLifetime.REPLY`. Add `"VelesLifetime",` to `releaseHookForbidden` with a comment that says what it is.
- [ ] **Step 4: Run** AND `me.nagaev.veles.*`, then `cd android && ./gradlew :app:compileReleaseKotlin :app:ktlintCheck :app:detekt` (the names of the lint tasks as `android/AGENTS.md` gives them). Expected: PASS.
- [ ] **Step 5: Run the release check** as `scripts/verify-commands.json` runs `releaseHookGuard`. Expected: PASS. Then two deliberate breaks, each undone with `git checkout` and its output noted for the verification record. (a) Copy the debug file over the release file and run AND `me.nagaev.veles.debugpairing.ReleaseGuardStringsTest`: `the_short_lifetime_is_forbidden_in_release` fails. The package check may still pass here, because R8 removes an object that nothing calls. (b) Keep (a), and add to the release source set a small exported `BroadcastReceiver`, with its manifest entry, that calls `ShortLifetime.set` for the action `me.nagaev.veles.debug.DELIVERY_LIFETIME` and answers with `ShortLifetime.REPLY`; `releaseHookGuard` fails with `contains forbidden release string`.
- [ ] **Step 6: Commit** `test(android): let a debug build shorten the lifetime of new codes`.

## Task 3: Steps in modules (tasks.md 2.1)

**Files:**
- Create: `web-extension/test/device-matrix/steps/{codes,peers,state,browser}.ts`, `web-extension/test/device-matrix/load.ts`
- Modify: `device-steps.ts`, `steps.ts`, `device-steps.test.ts`

**Interfaces:**
- `load.ts`: the only file with `import()`.

```ts
/** The step modules, by path from the tool's folder. */
export type ModulePath = `steps/${string}.ts` | `phone-actions/${string}.ts`;
/** What one case used. The computer notes its scripts in the same record. */
export class Usage {
    note(file: string): void;
    /** Forgets everything: called for each case, after the recovery of a killed run. */
    begin(): void;
    files(): string[]; // sorted, without doubles
}
export class Loader {
    constructor(usage: Usage);
    /** Notes every call, also when the module is loaded already. */
    async module<T>(path: ModulePath): Promise<T>;
}
export const STEP_MODULES: Record<string, ModulePath>; // step name -> module, as the table in design D6
```

- Each step module exports `create(run: Run, device: DeviceSteps): Record<string, (step: Step) => Promise<unknown>>`, keyed by step name; `steps/peers.ts` and `steps/codes.ts` also return the opposites under `restoreStore`, `dropPeer`, `copyOff` and `keepCopy` (what `beforeClick` does for `set_automatic_copy`).
- `DeviceSteps` keeps `text`, `phones`, `rowText`, `delay`, `quiet`, `phone`, `computer`, and what the modules share: `inExtension`, `read`, `write`, `stored`, `roles`, `rowIndex`, `row`, `peerOf`, `until`, `rows`, `phoneOf`. These become public. State of one group moves with it: `kept` to `codes` (read by `state.ts` through `device.shared`), `states` to `state`, `addresses`, `handles` and `madeUp` to `peers`.
- `DeviceSteps.command(name: string): Promise<(step: Step) => Promise<unknown>>` replaces `commands()`: an own step at once, else through `Loader.module` each time; the made module object is kept per run.
- `Run.step` asks its own commands (`open`, `newTab`, `closeTab`, `click`, `event`, `posted`, `pause`, `mark`), then `device.command`.

- [ ] **Step 1: Change `device-steps.test.ts`** to `(await device.command('pair'))(step)` in place of `device.commands().pair(step)`, with no change of an assertion, and add one test: every name of `STEPS` in `case.ts` is a command of `Run`, of `DeviceSteps` or a key of `STEP_MODULES`, and the module really returns it.
- [ ] **Step 2: Run** EXT `test/device-matrix/device-steps.test.ts`. Expected: FAIL, `command` is not a function.
- [ ] **Step 3: Move the code.** Method bodies move unchanged; only `this.` prefixes change.
- [ ] **Step 4: Run** EXT `test/device-matrix` and `npm run lint` and the type check of the extension. Expected: PASS.
- [ ] **Step 5: Run a case without devices** to prove the loading in plain Node. The fake host answers no connect, so no committed case with connected phones can pass. Write a private case in the scratch folder: `open`, `text` "Connector ready.", `tabs` with `count` 1, `screenshot`, `stopWorkers`, `closeTab`. Then `npm run build` and `VELES_TEST_CHROMIUM=<Playwright's chromium> npm run device-matrix -- <private case> <scratch folder> --fake-host`, before and after the move. Expected: the same result both times, with the steps of `steps/browser.ts` done.
- [ ] **Step 6: Commit** `test(web-extension): load the rare device steps from modules`.

## Task 4: Phone actions in modules (tasks.md 2.2)

**Files:**
- Create: `phone-actions/{sharing,app,lock,permission,burst}.ts`
- Modify: `phone.ts`, `phone.test.ts`, `load.ts`

**Interfaces:**
- `PHONE_MODULES: Record<string, ModulePath>` in `load.ts` (action -> module, as in design D6).
- Each module exports `create(phone: PhoneTools): Record<string, (value?: string) => Promise<unknown>>`. `PhoneTools` in `phone.ts` holds what they share: `options`, `shell`, `step`, `screen`, `tap`, `waitScreen`, `openSharing`, `wake`, `probe`, `post`.
- `Phone.run(action, value)` keeps its signature. `stayOn`, `post`, `pairingCode`, `forget`, `events`, `state`, the traces and `facts` stay in `phone.ts`. `settled()` stays and awaits `burst`, which the burst module sets through `PhoneTools.background(promise)`.
- `phone(options)` takes an optional `loader?: Loader`, by default a new one. `run` calls `Loader.module` for each action. `devices()` in `setup-run.ts` makes one `Usage` and gives it to the phones, the computer and, through `Attached.usage`, to the runs.

- [ ] **Step 1: Add the test** that every key of `PHONE_ACTIONS` in `case.ts` is a key of `PHONE_MODULES` and that its module returns it. The other tests stay as they are, because `run` keeps its signature.
- [ ] **Step 2: Run** EXT `test/device-matrix/phone.test.ts`. Expected: FAIL, no `PHONE_MODULES`.
- [ ] **Step 3: Move the code**, unchanged as in Task 3.
- [ ] **Step 4: Run** EXT `test/device-matrix`, lint and type check. Expected: PASS.
- [ ] **Step 5: Commit** `test(web-extension): load the phone actions from modules`.

## Task 5: The identity holds what a case uses (tasks.md 3.1, 3.2)

**Files:**
- Create: `uses.ts`, `uses.test.ts`
- Modify: `store.ts`, `setup-run.ts`, `rehearsal.ts`, `rehearsal.test.ts`, `computer.ts`, `run.ts`, `web-extension/package.json`

**Interfaces:**

```ts
// uses.ts
export interface Uses { modules: string[]; scripts: string[] } // paths from the tool's folder, sorted
/** What the steps and their opposites use on this platform. */
export function usesOf(test: Case, platform: Platform): Uses;
/** The files that `entry` imports as values, directly or through others; from the folder's files. */
export function closure(entry: string, read: (file: string) => string): string[];
/** Core, modules with their own closure, and scripts, by the SHA-256 of their content. */
export function usedFiles(test: Case, platform: Platform, read: (file: string) => string): Record<string, string>;
/** What ran and is not in `usedFiles`. */
export function uncounted(used: Record<string, string>, ran: Iterable<string>): string[];
/** The settings of this run as one text. */
export function usedConfig(config: Config, platform: Platform): string; // JSON of { phones, app, computer }
```

- `computer.ts` exports `scriptsOf(action: string, platform: Platform): string[]` (its file, and the file of its opposite) and `ALWAYS: Record<Platform, string[]>` (the host script, on Windows with `common.ps1`, which goes before every script), `OBSERVER: Record<Platform, string[]>` (observe and stop). `ShellComputer` calls `usage.note` for each file that it sends (`usage` is a field of its options).
- The opposites: `stopApp` and `killProcess` -> `startApp`, `shareOff` -> `shareOn`, `lock` -> `unlock`, `revokePermission` -> `grantPermission` and `startApp`. A module that starts sharing again uses `PhoneTools.openSharing`, which is in the core; when an action calls another action, the table names both modules. The `clipboard` step counts the script of the browser. A `click` on `set_automatic_copy` uses `steps/codes.ts`, one on `ask_remove` uses `steps/peers.ts`.
- `identityOf` takes `test: Case` too, and passes `tool: usedFiles(...)` and `config: usedConfig(...)`.

- [ ] **Step 1: Write the failing tests** in `uses.test.ts`, over a made-up reader that returns the real files of the folder, with one of them edited:

```ts
const same = ['README.md', 'coverage.json', 'steps/state.ts', 'phone-actions/lock.ts',
    'remote/macos/host.sh', 'remote/windows/radio.ps1', 'cases/copy.json'];
const other = ['steps.ts', 'waits.ts', 'device-steps.ts', 'steps/codes.ts', 'phone-actions/app.ts', 'remote/windows/host.ps1', 'remote/windows/common.ps1'];
it.each(same)('an edit of %s keeps the files of stop-app on Windows', ...toEqual(before));
it.each(other)('an edit of %s changes them', ...not.toEqual(before));
it('leaves out an import that is only a type');
it('counts the script of an opposite', // closeBrowser also counts startBrowser's file
it('names a file that ran and was not counted', // uncounted({ 'steps.ts': 'x' }, ['steps/pair.ts']) is ['steps/pair.ts']
it('keeps the settings of the other computer out', // usedConfig is equal after a change of config.computers.macos
it('finds import() in load.ts only'); // scan of all non-test files of the folder
it('covers every step, phone action and computer action of case.ts, with their modules and scripts');
it('counts the browser script for a clipboard step alone');
```

- [ ] **Step 2: Run** EXT `test/device-matrix/uses.test.ts`. Expected: FAIL, no module `uses.ts`.
- [ ] **Step 3: Implement.** `closure` finds `import ... from './x.ts'` and `export ... from './x.ts'`, skips `import type`, and resolves relative to the file, `../connector/contract-oracle.ts` and the files in `src/` included. `sources()` stays for `judgement.json`.
- [ ] **Step 4: Keep no uncounted rehearsal.** `usage.begin()` runs before the first step of each case, after `recover`. After a passed rehearsal and its restore `run.ts` calls `uncounted(used, usage.files())`. Add to `uses.test.ts`: a module that an earlier case loaded is noted again for the next one, and what was noted before `begin()` is gone. When it is not empty, the rehearsal is not stored, and the output is `the rehearsal used a file that is not counted: <file>`, and the exit code is 1.
- [ ] **Step 5: Run** EXT `test/device-matrix`, lint, type check. Expected: PASS.
- [ ] **Step 6: Commit** `test(web-extension): keep a rehearsal valid until something its case uses changes`.

## Task 6: Which cases share a page (tasks.md 4.1)

**Files:**
- Create: `session-plan.ts`, `session-plan.test.ts`
- Modify: `case.ts` (`fresh?: string` in `Case` and `CASE_FIELDS`), `cases/*.json` (those that are not linked), `web-extension/package.json`

**Interfaces:**

```ts
/** The ordinary ending; compared field by field, `reason` aside. */
export const ENDING: readonly Omit<Step, 'reason'>[] = [
    { do: 'click', action: 'disconnect' },
    { do: 'phones', connected: 1 },
    { do: 'quiet', seconds: 5, none: ['connect'] },
    { do: 'click', action: 'disconnect' },
    { do: 'phones', connected: 0 },
    { do: 'quiet', seconds: 5, none: ['connect'] },
];
/** Standard start and exactly this ending, no `times`, no `lock`: it can take over a page. */
export function linked(test: Case): boolean;
/** Linked, and every step leaves the page as the next case expects it. */
export function handsOn(test: Case): boolean;
/** `fresh` is there exactly when the case is not linked. */
export function freshProblems(name: string, test: Case): string[];
export type Start = 'fresh' | 'linked';
/** For each case whether it may take over from the one before, if that passes. */
export function plan(tests: Case[]): Start[]; // [i] is 'linked' when handsOn(tests[i-1]) && linked(tests[i])
```

- [ ] **Step 1: Write the failing tests:** `linked` is true for `stop-app`, `delivery`, `kill-host`, `radio-links`, `copy`, and false for `after-disconnect`, `close-port`, `kill-open`, `expired-code`, `locked-default-policy`, and for `delivery` with a window of 6 s, a `timeout`, a `row` or without `none` in its ending; `handsOn` is false for `copy`, `toolbar` and a case that clicks `ask_remove`, and true for `stop-app`, `delivery`, `kill-host`, `radio-pull`; `plan([delivery, copy, stopApp])` is `['fresh', 'linked', 'fresh']`; for every file in `cases/`, `freshProblems` is empty.
- [ ] **Step 2: Run** EXT `test/device-matrix/session-plan.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, with the steps and actions that `handsOn` allows as two constant sets, from design D4. Add `fresh` with a true reason to each case that is not linked, for example `"fresh": "changes the stored address before the page opens"`. `checkCase` accepts the field and does not demand it, so that one earlier case file still runs alone.
- [ ] **Step 4: Run** EXT `test/device-matrix`. Expected: PASS, `compare.test.ts` included.
- [ ] **Step 5: Commit** `test(web-extension): say which device cases need a fresh start`.

## Task 7: A run hands its page on (tasks.md 4.2)

**Files:**
- Create: `tap-reports.ts`, `tap-reports.test.ts`, `handover.test.ts`
- Modify: `steps.ts`, `observed.ts` (`MessageWaits` with a first floor), `web-extension/package.json`

**Interfaces:**

```ts
// tap-reports.ts
/** Sets the tap's binding once per browser context and passes each report to the present run. */
export class TapReports {
    /** With null the reports are kept in order; the next receiver gets them first. */
    receive(receiver: ((page: Page, entry: LogEntry) => void) | null): void;
    install(context: BrowserContext): Promise<void>; // a second call for the same context does nothing
}

// steps.ts
export interface Handed {
    from: string;                 // name of the case before
    page: Page;
    localPort: number;            // the page's own number of the open port
    entries: LogEntry[];          // of that port, from its `open` on, with port: 1
    arrivals: number[];           // the driver's times of these entries
    secrets: ReadonlySet<string>;
}
class Run {
    constructor(browser, options, surroundings: Surroundings & { taps?: TapReports; handed?: Handed });
    /** What the next case can take, or why not. Takes the copy and `taps.receive(null)` in one step, without a wait. */
    handOver(name: string): Handed | string;
    /** `last` false: more steps follow. `completed` becomes true only after a call with `last`, and step numbers go on. */
    steps(steps: Step[], options?: { last: boolean }): Promise<void>; // default: { last: true }
    /** The case has done all of its own steps; said by the hand-over. */
    markHanded(): void; // sets `completed`
}
```

- `Run` with `handed` begins its log with `{ dir: 'action', data: { carried: handed.from } }`, then the entries; it counts one opened port, and `new MessageWaits(entries.length)`. Its first `open` step uses the handed page. `handOver` returns a reason when there is not exactly one open page, when not exactly one port is open, or when the judge finds something: `isClean(judge(entries))` is false. After a hand-over the old `Run` has no pages, so its `cleanUp` closes none.
- `Browser` reattachment (`reattach`) calls `install` with the new context.

- [ ] **Step 1: Write the failing tests** in `handover.test.ts`, with made-up pages and logs as in `observed.test.ts` and `judge.test.ts`:

```ts
it('numbers the open port as 1 and leaves out the ended one'); // log with ports 1 (ended) and 2 (open) -> all entries port 1
it('opens no page for the first open step, and one for a later newTab');
it('lets no message from before answer a wait'); // a `connected` in the carried entries, waitMessage(connected) fails after its timeout
it('finds a record that was sent in the case before'); // same send in both parts -> repeatedSends not empty
it('gives a reason with two pages, with no open port, and with an unanswered request');
it('hides the codes and names of the case before'); // secrets are taken over
it('is completed only after its last step, and counts the steps on'); // steps(first part, { last: false }) -> completed false; the next step's number goes on
```

and in `tap-reports.test.ts`: two runs on one context call `exposeBinding` once, a report after the change goes to the second run only, and a report between the two receivers is the first that the second gets.

- [ ] **Step 2: Run** EXT with both files. Expected: FAIL.
- [ ] **Step 3: Implement.** A log with `carried` first is judged as any other: `judge` skips entries of `dir: 'action'` already.
- [ ] **Step 4: Run** EXT `test/device-matrix`, lint, type check. Expected: PASS.
- [ ] **Step 5: Commit** `test(web-extension): hand an open connector page to the next case`.

## Task 8: The session (tasks.md 4.3)

**Files:**
- Create: `case-run.ts`, `session.ts`, `session.test.ts`
- Modify: `run.ts`, `outside.ts` (`restore(keep?: (step: Step) => boolean)`, `open(keep?): Step[]`), `store.ts`, `store.test.ts`, `outside.test.ts`, `web-extension/package.json`

**Interfaces:**

```ts
// session.ts: no Playwright and no file access, so that a made-up runner shows each path
export interface CaseEntry { name: string; path: string; test: Case }
export type CaseResult = {
    name: string;
    verdict: 'clean' | 'not clean' | 'not run';
    start: 'fresh' | 'linked' | null;
    why?: string;          // why fresh, why not clean, why not run
    ending?: string;       // the case that ran the ordinary ending
    seconds: number;
};
export interface Runner {
    /** Runs one case. `mayHand` says that the next one could take the page. */
    run(entry: CaseEntry, options: { start: Start; mayHand: boolean }): Promise<{
        clean: boolean; handed: boolean; notHanded?: string; notRestored: string[]; seconds: number;
    }>;
    /** Writes the verdict of a case again when the ending of its chain is known. */
    settleEnding(name: string, ending: { in: string; clean: boolean }): Promise<void>;
    stopped(): boolean;
    /** Closes a handed page that no case took. `runSession` calls it in a `finally`, before the last restore. */
    end(): Promise<void>;
}
export function runSession(entries: CaseEntry[], runner: Runner): Promise<CaseResult[]>;

// case-run.ts
export function caseRunner(session: Session): Runner; // what `execute` in run.ts does today for one case
```

- `run` with `mayHand` runs the steps without the last six, first checks that both phones are connected, that the page shows "Connector ready." and that `opposites.open()` holds nothing but `stayOn`, waits up to 10 s until the judge finds nothing (only an unanswered request is worth the wait), and calls `handOver` last, because it takes the page away. When a check fails or `handOver` gives a reason it runs the last six steps itself, with `last: true`. `handOver` changes nothing when it gives a reason. The runner keeps the `Handed` value and closes its page when the session ends or the next `Run` was not made. Only after a real hand-over does it call `markHanded()`.
- `storeRun` gets `ending?: { in: string | null; clean: boolean }`. `judgement.json` has the field only for a case that handed its page on, and `clean` is false while `in` is null.
- `session.json`: `{ "cases": CaseResult[], "seconds": <from the start of the process to its end>, "started": [...] }`, without private data, written after each case too.
- Arguments: `run.ts <case.json>... <output folder> [options]`. The folder of a case is `<output>` for one case and `<output>/<name>` for several, where `name` is the file name without `.json`.

- [ ] **Step 1: Write the failing tests** in `session.test.ts` with a made-up `Runner`:

```ts
it('starts the second linked case on the page of the first'); // starts: fresh, linked, linked
it('starts fresh when the page was not handed on, and says why');
it('makes an earlier case clean only with the clean ending of its chain');
it('makes the earlier cases of a chain not clean when a later one fails, and names them to run again');
it('starts fresh after a failed case and goes on');
it('closes a handed page that no case took'); // a stop between two cases: `end` was called, once
it('lets a case end on its own page when a phone is not connected at the hand-over');
it('runs nothing more when something is not put back'); // the rest: not run, with the reason
it('runs nothing more after a stop'); // the rest: not run, the first not clean when its ending is open
it('gives one case the same path as before'); // mayHand false, start fresh, no ending
it('makes a case not clean when its page was not taken and its own ending fails'); // with a Run over a made-up page, through caseRunner's part that decides
```

in `outside.test.ts`: `restore((step) => step.action === 'stayOn')` keeps that one open; in `store.test.ts`: a run with `ending.in` null is not clean; and for the arguments: two cases of the same name are refused, problems of all cases are printed together, one folder and no case is the usage text.

- [ ] **Step 2: Run** EXT with the three files. Expected: FAIL.
- [ ] **Step 3: Implement.** `execute` goes to `case-run.ts` in parts that each stay below 15. `keepAwake` runs at a fresh start only. The gate runs for all cases before the first step and gives one command with all missing rehearsals: `npm run device-matrix -- <cases> <folder>-rehearsal <options> --rehearse`. Rehearsals of a chain are stored when the ending passed.
- [ ] **Step 4: Run** EXT `test/device-matrix`, lint, type check, `python3 -I verify/complexity/cli.py show web-extension/test/device-matrix/*.ts`. Expected: PASS, no new function above 15.
- [ ] **Step 5: The hand-over in a real browser, without phones.** No case with connected phones passes on the fake host, so a whole linked session runs for the first time in Task 14. Before that, a script in the scratch folder, not committed, makes one `Run` on the fake host's Chromium with `open` and `text` "Connector ready.", calls `handOver`, makes a second `Run` with the result, and runs `open`, `text`, `click` with `action` `retry`, and `event` `ready` with `port` 2, as `reconnect.json` does; a second tab would open no port, because one page owns the bridge. Expected: the first `open` opens no page, the log begins with `carried` and port 1, the new port is 2, and the judge finds nothing. If `retry` is not visible while the page is ready, use the step by which `reconnect.json` brings it up.
- [ ] **Step 6: Deliberate break:** let `runSession` ignore the ending's verdict; the third test must fail. Undo it and note the output.
- [ ] **Step 7: Commit** `test(web-extension): run several device cases in one session`.

## Task 9: The short cases (tasks.md 5.2)

**Files:**
- Create: `phone-actions/lifetime.ts`, `cases/expired-code-short.json`, `cases/locked-default-policy-short.json`
- Modify: `load.ts`, `case.ts` (`PHONE_ACTIONS`), `phone.test.ts`, `coverage.json`, `docs/device-runs.md` (list of automated cases)

**Interfaces:**
- Phone action `lifetime`, `value` = whole seconds 5 to 600; `checkCase` demands the value. It sends `DeliveryDebugReceiver`, `DELIVERY_LIFETIME`, `--es seconds <value>`. Before a value other than 600 it adds the opposite `{ do: 'phone', phone, action: 'lifetime', value: '600' }`; with 600 it marks that opposite as done.
- An answer without `VelesLifetime seconds=<value>` fails with `the app on phone <role> has no shorter lifetime: install the debug app of this version`.

- [ ] **Step 1: Write the failing tests** in `phone.test.ts`: the exact arguments of the broadcast; the opposite is noted before the broadcast; the error text for the answer `VelesLifetime refused` and for an empty answer; `600` ends the opposite, also on a fresh process.
- [ ] **Step 2: Run** EXT `test/device-matrix/phone.test.ts`. Expected: FAIL, unknown action.
- [ ] **Step 3: Implement**, then write the cases.

`expired-code-short`: the steps of `expired-code` with `{ "do": "phone", "phone": "a", "action": "lifetime", "value": "30" }` before the `code` step and `{ "do": "delay", "seconds": 35, "reason": "the code must pass its expiry of 30 seconds" }` in place of 1860 s. `from`: `"expired-code, with the shorter lifetime of a debug build"`. `fresh`: the browser is closed.

`locked-default-policy-short`, all `delay` steps `since` the mark `locked`: standard start; `lifetime` 90 on phone A; `lock`; mark; sample `start`; delay 10; `code` with `wait: false`; delay 3 without `since`; sample `posted`; `click disconnect` row a, `phones` 1, `click connect_phone` row a, `phones` row a; delay 3; sample `locked-reconnect` with `pull`; delay 40; `unlock`; sample `unlock`; `click refresh_codes` row a; delay 3; sample `after-unlock` with `pull`; `codeShown`; delay 110; `click refresh_codes` row a; delay 3; sample `after-expiry` with `pull`; `codeAbsent` with `needsTime`. `fresh`: the phone is locked.

`checks`: the texts of the long case with ` (short lifetime)` added. `coverage.json`: a row for each check with the tests of the long case's rows. Both cases go into the list of `docs/device-runs.md`.

- [ ] **Step 4: Run** EXT `test/device-matrix`. Expected: PASS, `coverage.test.ts`, `compare.test.ts`, `session-plan.test.ts` and `uses.test.ts` included.
- [ ] **Step 5: Commit** `test(web-extension): add short variants of the expiry cases`.

## Task 10: The smoke case, pairing again, and the timing check (tasks.md 5.1, 5.3)

**Files:**
- Create: `cases/smoke.json`, `cases/pair-again.json`
- Modify: `coverage.json`, `docs/checks/gate_c_timing.py`, `docs/checks/test_gate_c_timing.py`

- [ ] **Step 1: Write `smoke.json`:** `from`: `"the short check of every contract change"`; `checks`: `"a code of each phone reaches the page"`, `"both phones come back after the host was killed"`; steps: standard start, `code` a, `computer killHost`, `event ready port 2`, `phones` 2 (60 s), `code` b, the ordinary ending. Rows in `coverage.json` with `device`: `the radio carries the code` and `the system must end the links of a killed process before the phones can connect again`.
  Write `pair-again.json`: `from`: `"remove-phone and pair-phones"`; `checks`: `"a removed phone pairs again over the radio and delivers"`; steps: standard start, `click ask_remove` row a, `click confirm_remove`, `phones` 1, `pair` a, `phones` 2 (90 s), `code` a, the ordinary ending. Row with `device`: `the pairing runs over the radio`.
- [ ] **Step 2: Add a test** to `session-plan.test.ts`: `fixedSeconds(smoke) < LONG_RUN_SECONDS`, `linked(smoke)`, `handsOn(smoke)`, `linked(pairAgain)` and not `handsOn(pairAgain)`. Run EXT `test/device-matrix`. Expected: PASS.
- [ ] **Step 3: Write the failing tests** of the timing check: a short run (event at 10 s, lifetime 90 s, unlock at 40 s, retrieved at 43 s, gone at 113 s) fails without options with `the event did not arrive at minute 20 within 1 minute` and `the lifetime of the event is not 600 s`; with `--event-at 10 --lifetime 90` it passes and prints `locked phone run: pass (short run: event at 10 s, lifetime 90 s)`; the long run without options prints `locked phone run: pass` as before; one option without the other is the usage text and exit code 1.
- [ ] **Step 4: Run** PY. Expected: FAIL.
- [ ] **Step 5: Implement.** `judge(run, event_at=EVENT_AT_MILLIS, lifetime=LIFETIME_MILLIS)`. The tolerance of the event's arrival is 60 s by default and 10 s with the options.
- [ ] **Step 6: Run** PY. Expected: PASS.
- [ ] **Step 7: Commit** `test(web-extension): add the smoke and pair-again cases, judge a short locked run`.

## Task 11: From changed files to cases (tasks.md 6.1)

**Files:**
- Create: `areas.json`, `case-seconds.json`, `affected.ts`, `affected.test.ts`
- Modify: `coverage.ts` (`faultOn?: Platform` in `Row` and `FIELDS`), `coverage.json` (`"faultOn": "windows"` for `close-host-killed`), `coverage.test.ts`, `web-extension/package.json`

**Interfaces:**

```ts
export interface Area { paths: string[]; topics: string[]; platform?: Platform; note?: string }
export interface AreaTable { topics: Record<string, string[]>; areas: Area[]; notChosen: Record<string, string> }
export function matches(pattern: string, path: string): boolean; // `*` in a segment, `**` over segments
export function areaOf(table: AreaTable, path: string): Area | null; // the first row wins
export interface Affected {
    files: { file: string; topics: string[] }[];
    /** One entry per computer; empty when the contract is not touched. */
    runs: { platform: Platform; cases: string[] }[];
    covered: string[];
    failing: { name: string; issues: number[] }[];
    notes: string[];
}
export function affected(input: { changed: string[]; table: AreaTable; coverage: Coverage; cases: Record<string, Case>; computer: Platform | null }): Affected;
export interface Seconds { start: number; fresh: number; work: Record<string, Partial<Record<Platform, number>>> }
export function expected(cases: string[], platform: Platform, from: { tests: Record<string, Case>; seconds: Seconds }): { cases: { name: string; seconds: number; estimate: boolean }[]; total: number; rehearsals: number };
export function tableProblems(table: AreaTable, cases: string[], notAutomated: string[]): string[];
export function stale(table: AreaTable, tracked: string[]): string[];
```

Topics (automated cases included):

| Topic | Cases |
| --- | --- |
| `link-end` | close-port, close-shutdown, close-tab, close-browser, close-host-killed, kill-host, after-shutdown, after-tab-closed, after-disconnect |
| `link-start` | delivery, kill-open, kill-scheduled, reconnect, connect-to-absent-phone, stale-address, unusable-address, made-up-address, late-events |
| `phone-link` | stop-app, delivery, one-phone-fails, force-stop |
| `phone-service` | stop-app, delivery, force-stop, process-ended, permission-revoked |
| `advertising` | stop-app, kill-scheduled |
| `several-phones` | other-fails, ambiguous-address, one-phone-fails |
| `search` | radio-search, radio-search-panel, ambiguous-address |
| `radio` | radio-links, radio-links-long, radio-pull, radio-search |
| `service-busy` | service-held |
| `transfer` | delivery, pull |
| `pairing` | pair-again, remove-phone, damaged-trust-store |
| `host-start` | kill-host, close-browser, host-missing, host-removed, host-replaced, browser-reopened |
| `lock` | locked-default-policy, locked-default-policy-short |
| `expiry` | expired-code, expired-code-short, page-reopened, worker-restarted |
| `page` | copy, toolbar |

Areas, in this order (`A` = `android/app/src/main/java/me/nagaev/veles`, `H` = `native-bridge/host`, `W` = `web-extension/src`):

| Paths | Topics | Platform, note |
| --- | --- | --- |
| `H/src/winrt*.rs` | link-end, link-start, search, radio, service-busy | windows |
| `H/src/macos*.rs`, `H/vendor/bluest/**` | link-end, link-start, search, radio | macos |
| `H/src/{runtime,cleanup,closejoin}.rs` | link-end | |
| `H/src/{host,core,ingress}.rs`, `H/src/bin/**` | link-end, link-start, host-start | |
| `H/src/{framing,strict_json,base64,protocol,limits,buffer,fragment,outqueue,admission}.rs` | transfer, link-start | |
| `H/src/**`, `H/Cargo.toml`, `H/Cargo.lock` | link-end, link-start, search, radio, transfer | |
| `native-bridge/installer/tests/**`, `.../acceptance/**`, `.../scripts/test_*.py`, `.../scripts/evidence.py`, `.../*.md`, `.../.gitignore` | none | note: tests, evidence and documentation of the installer |
| `native-bridge/installer/macos/**`, `native-bridge/installer/src/platform/macos*.rs`, `native-bridge/installer/src/platform/macos/**` | host-start | macos; the same note as below |
| `native-bridge/installer/windows/**`, `native-bridge/installer/src/platform/windows*.rs`, `native-bridge/installer/src/platform/windows/**` | host-start | windows; the same note as below |
| `native-bridge/installer/**` | host-start | note: no device case installs the bridge; check the installation itself by hand |
| `native-bridge/src-tauri/**` | host-start | same note |
| `rust/veles-crypto/src/**`, `rust/Cargo.*`, `rust/veles-crypto/Cargo.toml` | pairing, transfer | |
| `protocol/v1/**` | pairing, transfer | |
| `A/sharing/SharingGattServer.kt`, `A/sharing/GattTransport.kt` | phone-link | |
| `A/sharing/SharingCard*.kt` | none | note: only text on the phone |
| `A/sharing/{SharingService,SharingRuntime,DesktopSharing}.kt`, `android/app/src/main/AndroidManifest.xml` | phone-service, advertising | |
| `A/sharing/PairingControl.kt` | pairing | |
| `A/sharing/**` | phone-link, advertising | |
| `A/session/**` | transfer | |
| `A/pairing/**`, `A/trust/**`, `A/crypto/**` | pairing, transfer | |
| `A/delivery/AndroidPhoneStateSource.kt`, `A/delivery/DeliveryPolicy.kt`, `A/delivery/DeliveryDecision.kt` | lock | |
| `A/delivery/OtpEventBuffer.kt`, `A/delivery/DeliveryClock.kt` | expiry, lock | |
| `A/delivery/**` | transfer, lock, expiry | |
| `A/otp/{OtpClipboard,CopyDataReceiver}.kt` | none | note: the clipboard of the phone, outside the contract |
| `A/otp/*.kt` | phone-service, transfer | |
| `A/permissions/services/**` | phone-service | |
| `W/connector/{page-text,page-view,dialogs,focus,keyed-list,announcer,diagnostics}.ts` | none | note: only what the page shows |
| `W/connector/{copy-panel,code-cards,automatic-copy,synthetic-copy}.ts`, `W/background/{clipboard,history-badge}.ts`, `W/delivery/copy-setting.ts` | page | |
| `W/connector/{search-devices,search-trials,panels,panel-focus}.ts` | search | |
| `W/connector/bluetooth-watch.ts` | radio | |
| `W/connector/{pairing-flow,revocation}.ts` | pairing | |
| `W/connector/{phones,phone-connects,phone-directory,failure-scope,hints}.ts` | link-start, several-phones | |
| `W/connector/{protocol,limits,sessions}.ts` | transfer | |
| `W/connector/{port,lifecycle,bootstrap-lifecycle,ownership,link-releases}.ts` | link-end | |
| `W/connector/**`, `W/connector.ts` | link-start | |
| `W/manifest.ts`, `W/background.ts`, `W/background/**` | host-start | |
| `W/delivery/history*.ts` | expiry | |
| `W/delivery/**`, `W/session/**` | transfer | |
| `W/pairing/**`, `W/trust/**` | pairing, transfer | |

A pattern in braces is written out as one path each in `areas.json`. When a file of a row turns out to belong elsewhere while you write the table, move it and say so in the pull request.

`case-seconds.json`: `start` 20, `fresh` 12, `work` from `docs/evidence/device-runs/rehearsals.md`: the seconds ("After the review" where it is there) minus 1 for each `delay` and `quiet` step. `smoke` takes the value of `kill-host`; `pair-again` takes 40 s until it was measured. `notChosen` in `areas.json` holds `smoke` ("always runs first") and `pair-phones` ("needs phones without a pairing: the test setup runs it"). A case that failed or has no value there is left out; a case without any value counts 60 s and is an estimate.

- [ ] **Step 1: Write the failing tests:**

```ts
it.each([ // each contract area of the rule leads to a case, and which computer
    ['A/sharing/SharingGattServer.kt', ['smoke', 'stop-app', 'delivery'], 'windows'],
    ['H/src/winrt.rs', /* contains */ ['service-held', 'close-tab'], 'windows'],
    ['H/src/macos.rs', ['radio-links', 'close-tab'], 'macos'],
    ['A/permissions/services/CompanionAssociationService.kt', ['smoke', 'stop-app'], 'windows'],
    ['native-bridge/installer/src/operations.rs', ['kill-host', 'close-browser'], 'windows'],
    ['native-bridge/installer/src/platform/macos.rs', ['kill-host', 'close-browser'], 'macos'],
    ['A/otp/PackageReplacedReceiver.kt', ['smoke', 'stop-app'], 'windows'],
    ['protocol/v1/envelope.schema.json', ['pair-again', 'delivery'], 'windows'],
    ['W/session/engine.ts', ['delivery'], 'windows'],
]);
it('chooses the smoke case alone when tests cover the rest'); // AndroidPhoneStateSource.kt -> ['smoke'], covered has locked-default-policy
it('names a failing case with its issue and does not run it'); // phones.ts -> other-fails, 267
it('runs a case on the platform where its fault does not hold'); // close-host-killed: in the run on macos, failing on windows
it('runs shared cases on macOS when only macOS code changed beside them'); // macos.rs and H/Cargo.toml -> one run, macos
it('gives cases to a new file under each root'); // '<root>/Brand-New.x' for each root that design D1 lists, by name
it('is empty for documentation, tests and a settings screen');
it('counts a moved file at both places');
it('gives one run for each computer when both backends changed, shared cases on the first');
it('puts smoke first, then the linked cases, then the others');
it('the committed table has no problems'); // tableProblems(...) toEqual([])
it('warns about a pattern without a file'); // stale() on a made-up list
it('adds the times'); // two linked cases: start + work + fixed - the ending's 10 s once; one fresh case more adds `fresh`
```

- [ ] **Step 2: Run** EXT `test/device-matrix/affected.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** and write both JSON files. `matches` turns the pattern into an anchored regular expression with every other character escaped.
- [ ] **Step 4: Run** EXT `test/device-matrix`. Expected: PASS.
- [ ] **Step 5: Commit** `test(web-extension): map source paths to device cases`.

## Task 12: The command (tasks.md 6.2)

**Files:**
- Create: `affected-cli.ts`, `affected-cli.test.ts`
- Modify: `web-extension/package.json` (`"device-affected": "node test/device-matrix/affected-cli.ts"`, the test list)

**Interfaces:**
- `changedFiles(git: (...args: string[]) => string, base: string): string[]`: `git merge-base <base> HEAD`, `git diff --name-only --no-renames -z <merge base>`, `git ls-files --others --exclude-standard -z`; sorted, without doubles, from the repository's root.
- `report(result: Affected, times: ..., stale: string[]): string`

- [ ] **Step 1: Write the failing tests.** `changedFiles` with a made-up `git`: the three commands, both places of a move, names with spaces; an unknown base gives `no such commit: <base>`. `report` as a whole text for `SharingGattServer.kt`, in this form:

```text
Changed files of the contract:
  android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt: phone-link
Covered by automated tests, not chosen: force-stop, one-phone-fails
Run on windows, about 195 s, and about 55 s more for rehearsals:
  smoke 45 s
  stop-app 139 s
  delivery 11 s
npm run device-matrix -- test/device-matrix/cases/smoke.json test/device-matrix/cases/stop-app.json test/device-matrix/cases/delivery.json <output folder> --computer windows
```

The numbers of the test come from a made-up table of times. Further texts: `The change does not touch the contract with real devices: no device case is affected.`; `This is more than 5 minutes: say so in the pull request.`; `Fails today, not in the run: other-fails (issue 267)`; `(estimate)` after a time that was not measured there; `note: ...`; `warning: no file matches <pattern> in areas.json`.
- [ ] **Step 2: Run** EXT `test/device-matrix/affected-cli.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run git with `execFileSync`, never through a shell. A base that begins with `-` is refused.
- [ ] **Step 4: Run** the tests, then the command itself for `5b0df067^`, `d6888465^`, `b6a78a61^` and `3f07b5a9^`. For the files of one commit alone, call `affected` on `git diff --name-only <c>^ <c>`. Keep the output for the pull request.
- [ ] **Step 5: Commit** `test(web-extension): add the command that names the affected device cases`.

## Task 13: Rule, documentation, gates (tasks.md 7.1, 7.2)

**Files:**
- Modify: `.agents/hooked-rules/repo-real-device-testing.md`, `docs/device-runs.md`, `docs/releasing.md`, `web-extension/test/device-matrix/README.md`, `docs.json`, `docs/otp-20-gate-c-runbook.md` (the options of the timing check)
- Create: `docs/dev/specs/affected-device-cases.mdx`, in the form of `docs/dev/specs/device-case-coverage.mdx`

- [ ] **Step 1: The rule.** The body's first item under "Then" becomes: "Run only the short smoke case and the affected cases, on each platform whose code changed; for shared code one computer is enough. A case that automated tests cover in full is not needed for one change. Aim for 5 minutes or less. `docs/device-runs.md` says how to find the cases." The item about a device case without a full automated test gets: "Two kinds of case are left out and named in the report: one that fails today because of a known fault, and one that needs phones without a pairing." No tool and no command in the body. The pointer stays.
- [ ] **Step 2: `docs/device-runs.md`.** "Which cases run": one task runs what `npm run device-affected -- <base>` prints; the command and its answer in a short example; an agent can add a case and must not leave one out without saying so; an automated case is not chosen for one change, the smoke case runs with every contract change; the full set has the long expiry cases, and does not need the short ones. "During a run": several cases in one call, and what ends a rehearsal. Remove the sentence that a contract change runs affected cases "in any case".
- [ ] **Step 3: The tool's `README.md`.** The list of cases in one call, `fresh`, the shared ending and what makes an earlier case not clean, `session.json`, the used files, the action `lifetime`, how to add a row to `areas.json`, a topic and a time.
- [ ] **Step 4: Run** the checks for the agent files, links and docs that `docs/AGENTS.md` names, then `openspec validate affected-device-checks --strict`. Expected: PASS.
- [ ] **Step 5: Run the gate** `node .agents/harness/verify-gate/cli.mjs run turn-end` in the background and wait for it. Expected: PASS.
- [ ] **Step 6: Third deliberate break** (the first two are in Tasks 2 and 8): take `steps/codes.ts` out of `STEP_MODULES`' use in `usesOf`; `uses.test.ts` must fail. Undo it.
- [ ] **Step 7: Commit** `docs: describe the affected device cases and the session`.

## Task 14: Real devices (tasks.md 8.1 to 8.5)

Before it: list the other sessions that use the phones or the PC and agree with them; load the skill for the home devices; read `docs/device-runs.md`. If a device cannot be used, ask the owner in the thread and wait, as they answered.

- [ ] **Step 1: The app.** Build the debug app as `android/AGENTS.md` says, with the approved key. Compare `apksigner verify --print-certs` of the new APK with the certificate of the installed app on each phone. They must be equal, otherwise stop and ask. `adb install -r` on both. Check that pairing, notification access and sharing are as before.
- [ ] **Step 2: The extension and the test setup** on the PC as `README.md` says (`npm run device-setup`), with the development build of this commit.
- [ ] **Step 3: Same verdicts.** Rehearse what the tool asks for. Run `stop-app`, `delivery` and `kill-host` each alone, then `smoke stop-app delivery kill-host` in one session. Expected: the same verdict for each. Note seconds, starts and the ending's case.
- [ ] **Step 4: A failure in the middle.** A private case file outside the repository, linked, that turns sharing off on phone A and then waits for a text that never comes. Session: `delivery`, that file, `delivery` under another file name. Expected: the first not clean with its reason, since the chain broke, or clean when it ran its own ending; the second not clean; sharing on again; the third fresh and clean.
- [ ] **Step 5: The typical change.** Take the printed command for the files of `5b0df067`. Run its rehearsal and the session, timed from the start of the first command to the end of the last. Expected: 300 s or less, all clean. If it is more, find the time in `session.json`, make the tool faster without shortening a window of a case, and run again.
- [ ] **Step 6: The short cases.** Rehearse and run `expired-code-short` and `locked-default-policy-short`. Judge the second with `gate_c_timing.py --event-at 10 --lifetime 90 <folder>/locked.json`: pass; without the options: fail. Then check with `DELIVERY_TIMES` that a new code has 600 s again.
- [ ] **Step 7: The rehearsal's life.** Rehearse `stop-app`; edit `README.md` of the tool: the run starts. Edit `phone-actions/app.ts` by a comment: the run is refused. Undo both.
- [ ] **Step 8: Every moved step ran.** From the logs list the step modules and phone actions that ran after Tasks 3 and 4. For each that did not run, run a short rehearsal of one case that uses it on Windows (`copy`, `radio-search-panel`, `permission-revoked`, `one-phone-fails`, `toolbar`), or name it in the record as not run and why. Run `pair-again` once in full: it covers `pair`, and a failure is put back by the tool.
- [ ] **Step 9: The record.** `docs/evidence/device-runs/affected-cases.md` with the tables of steps 3 to 8, the versions, and what did not run on macOS, and the judgements and `session.json` files in new folders; new lines for them in a checksum file of their own. Run the private data test over the new files. Update `case-seconds.json` with the measured Windows times and run EXT again.
- [ ] **Step 10: Put back** what the runs changed, and compare with step 1. Tell the other sessions that the devices are free.
- [ ] **Step 11: Commit** `test(web-extension): record the affected device cases on real devices`.

// One case of a call: its gate, its steps, what comes after them and its record.

import { access, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { Browser } from './browser.ts';
import { folderOf, type Arguments, type Listed } from './case-list.ts';
import { fixedSeconds, type Case, type Step } from './case.ts';
import { endStarted } from './computer.ts';
import { configSecrets } from './config.ts';
import { connected } from './device-steps.ts';
import { isClean, judge } from './judge.ts';
import { settle } from './outside.ts';
import { fileStore, mayRun } from './rehearsal.ts';
import {
    endTiming,
    hasSamples,
    offsets,
    startTiming,
    storeLocked,
    type Timing,
} from './run-times.ts';
import type { CaseEntry, Runner } from './session.ts';
import { ownSteps } from './session.ts';
import { identityOf, usedBy, type Attached, type Loaded } from './setup-run.ts';
import { Run, type Handed } from './steps.ts';
import { settleJudgement, storeRehearsal, storeRun, withoutSecrets } from './store.ts';
import type { TapReports } from './tap-reports.ts';
import { uncounted } from './uses.ts';
import { realClock, stoppable, waitFor } from './waits.ts';

/** Ctrl+C stops it, which ends every wait; the run then puts the devices back as after a failure. */
export const clock = stoppable(realClock);

/** How long a request of the case may stay without an answer before its page is not handed on. */
const ANSWER_LIMIT = 10_000;

/** The one change that stays between the cases of a chain. */
const keptAwake = (step: Step): boolean => step.action === 'stayOn';

/** What a case leaves for the end of its chain. */
interface Pending {
    own: boolean;
    /** The identity and the used files of a rehearsal that passed. */
    rehearsal?: { id: string; ran: string[] };
}

/** Everything that a call holds and has to give back. */
export interface Session {
    options: Arguments;
    cases: Listed[];
    loaded: Loaded | null;
    taps: TapReports;
    run?: Run;
    attached?: Attached;
    browser?: Browser;
    connect?: () => Promise<Browser>;
    /** Ends of what was started, last started first. */
    closing: (() => unknown)[];
    /** The identity of the setup of each case; null without devices. */
    ids: Map<string, string | null>;
    handed?: Handed;
    pending: Map<string, Pending>;
    stopped: boolean;
}

/** Prints a problem without the ids and codes of the run. */
export function say(session: Session, message: string): void {
    const config = session.loaded ? configSecrets(session.loaded.config) : [];
    console.error(withoutSecrets(message, [...(session.run?.secrets ?? []), ...config]));
}

/** What a run of one case has of its own. */
interface Own {
    test?: Case;
    handed?: Handed;
    output?: string;
}

/** A run on the browser of the session, with its secrets known. */
export async function newRun(session: Session, { test, handed, output }: Own = {}): Promise<Run> {
    const { options, attached, loaded, taps, browser } = session;
    if (!browser) throw new Error('no browser');
    const written = { ...options, output: output ?? options.output };
    const run = new Run(browser, written, {
        devices: attached?.devices,
        usage: attached?.usage,
        clock,
        taps,
        handed,
        attach: async () => {
            if (!session.connect) throw new Error('this run cannot attach to a browser again');
            return (session.browser = await session.connect());
        },
    });
    session.run = run;
    for (const secret of test?.secrets ?? []) run.secrets.add(secret);
    for (const secret of loaded ? configSecrets(loaded.config) : []) run.secrets.add(secret);
    await run.prepare();
    return run;
}

/** Puts the changes back; returns what could not be. */
export async function restore(session: Session, keep?: (step: Step) => boolean): Promise<string[]> {
    const { attached } = session;
    if (!attached) return [];
    clock.resume();
    await settle(attached.phones);
    const left = await attached.opposites.restore(keep);
    if (left.length > 0) console.error(`NOT put back: ${left.join(', ')}`);
    return left;
}

async function identities(session: Session, run: Run): Promise<void> {
    const { options, loaded, attached, cases } = session;
    if (!loaded || !attached) return;
    const page = await run.newExtensionPage('options.html');
    const version = session.browser?.context.browser()?.version() ?? '';
    for (const { name, test, text } of cases) {
        const setup = { test, caseText: text, tap: options.tap, loaded, attached };
        session.ids.set(name, await identityOf({ ...setup, page, browser: version }));
    }
    await page.close();
}

async function refusalOf(session: Session, entry: Listed, command: string): Promise<string | null> {
    const { options, loaded } = session;
    const id = session.ids.get(entry.name) ?? null;
    return mayRun({
        seconds: fixedSeconds(entry.test),
        fakeHost: options.fakeHost,
        realDevices: loaded !== null || process.env.VELES_BROWSER_CDP !== undefined,
        known: id !== null && (await fileStore(process.env, homedir()).has(id)),
        command,
    });
}

/** The one command that rehearses the cases that miss a rehearsal. */
function rehearsalCommand({ options, cases }: Session, missing: Listed[]): string {
    if (cases.length === 1) return options.command;
    const paths = missing.map((entry) => entry.path);
    const folder = `${options.output}-rehearsal`;
    return ['npm run device-matrix --', ...paths, folder, ...options.flags].join(' ');
}

/** Refuses the whole call when one long case has no passed rehearsal of this setup. */
export async function gate(session: Session, run: Run): Promise<void> {
    await identities(session, run);
    if (session.options.rehearsal) return;
    const missing: Listed[] = [];
    for (const entry of session.cases) {
        if ((await refusalOf(session, entry, '')) !== null) missing.push(entry);
    }
    if (missing.length === 0) return;
    const command = rehearsalCommand(session, missing);
    const refusal = await refusalOf(session, missing[0], command);
    const names = session.cases.length === 1 ? '' : `${missing.map((e) => e.name).join(', ')}: `;
    const why = session.loaded ? '' : ' (the installed builds cannot be read without --computer)';
    throw new Error(`${names}${refusal}${why}`);
}

async function drive<Result>(run: Run, steps: () => Promise<Result>): Promise<Result> {
    let reading = true;
    // Five times a second, while the steps run.
    const reader = (async () => {
        while (reading) {
            await run.readPage();
            await delay(200);
        }
    })();
    try {
        return await steps();
    } finally {
        await run.readPage();
        reading = false;
        await reader;
    }
}

/** The phones start awake and stay so, except in a case that locks one. */
async function keepAwake(session: Session, test: Case): Promise<void> {
    if (!session.attached) return;
    const { a, b } = session.attached.phones;
    await a.wake();
    await b.wake();
    if (test.steps.some((step) => step.action === 'lock')) return;
    await a.keepAwake();
    await b.keepAwake();
}

/** What goes wrong beside a case's steps costs that case its verdict, not the session. */
export async function noted<T>(problems: string[], work: Promise<T>): Promise<T | null> {
    try {
        return await work;
    } catch (error) {
        problems.push((error as Error).message);
        return null;
    }
}

/** A case that already went wrong beside its steps does not hand its page on. */
export const mayHandOn = (mayHand: boolean, problems: string[]): boolean =>
    mayHand && problems.length === 0;

/** Why the next case cannot take this page, or null. */
export async function notReady(session: Session, run: Run): Promise<string | null> {
    const open = session.attached?.opposites.open(keptAwake) ?? [];
    if (open.length > 0) return 'a change of the case is still open';
    const page = run.openPage();
    if (!page) return 'no connector page is open';
    if (!(await page.innerText('body')).includes('Connector ready.')) {
        return 'the page does not show that the connector is ready';
    }
    const rows = await page.locator('#phone-list li').allInnerTexts();
    if (rows.filter(connected).length !== 2) return 'a phone is not connected';
    // Only a request without an answer is worth the wait; `handOver` judges again.
    const answered = () => (isClean(judge(run.entries)) ? true : null);
    await waitFor(answered, { what: 'an answer', clock, timeout: ANSWER_LIMIT }).catch(
        () => undefined,
    );
    return null;
}

/** The end of the observation; a run that failed has its observer ended only. */
async function endObservation(
    session: Session,
    run: Run,
    { output, timing, cleanedAt }: { output: string; timing: Timing | null; cleanedAt: number },
): Promise<string[]> {
    const { attached, options } = session;
    if (!attached) return [];
    try {
        if (timing && run.completed) {
            const ending = {
                output: options.rehearsal ? null : output,
                attached,
                clock: realClock,
                timing,
                cleanedAt,
            };
            return await endTiming({ ...ending, log: run.entries });
        }
        await attached.devices.computer.endObserver();
        return [];
    } catch (error) {
        return [(error as Error).message];
    }
}

async function writeClocks(session: Session, output: string, timing: Timing): Promise<void> {
    if (!session.attached) return;
    const after = await offsets(session.attached, realClock);
    const text = JSON.stringify({ before: timing.before, after }, null, 4);
    await writeFile(join(output, 'clock.json'), `${text}\n`);
}

/** A passed rehearsal is kept only when its identity counts every file that the case ran. */
export function countsAll(session: Session, test: Case, ran: string[]): boolean {
    const { loaded } = session;
    const extra = loaded ? uncounted(usedBy(test, loaded.platform), ran) : [];
    for (const file of extra)
        say(session, `the rehearsal used a file that is not counted: ${file}`);
    return extra.length === 0;
}

const keep = (id: string): Promise<void> =>
    fileStore(process.env, homedir()).add(id, { passed: true });

/** What a case leaves behind for its record. */
interface Done {
    entry: Listed;
    run: Run;
    output: string;
    /** It handed its page on. */
    handed: boolean;
    problems: string[];
    notRestored: string[];
    seconds: number;
}

async function rehearsed(session: Session, done: Done): Promise<boolean> {
    const { entry, run, output, handed, problems, notRestored } = done;
    const passed = run.completed && notRestored.length === 0 && problems.length === 0;
    for (const problem of problems) say(session, problem);
    await storeRehearsal(run, output, passed, notRestored);
    const ran = run.usage.files();
    const own = passed && countsAll(session, entry.test, ran);
    const id = session.ids.get(entry.name) ?? null;
    if (handed) {
        const rehearsal = own && id !== null ? { id, ran } : undefined;
        session.pending.set(entry.name, { own, rehearsal });
    } else if (own && id !== null) {
        await keep(id);
    }
    return own;
}

async function recorded(session: Session, done: Done): Promise<boolean> {
    const { entry, run, output, handed, notRestored, seconds } = done;
    const { test, name } = entry;
    const locked = hasSamples(test) ? await storeLocked(output, run.entries) : [];
    const problems = [...done.problems, ...locked];
    for (const problem of problems) say(session, problem);
    const outcome = { output, tap: session.options.tap, test, seconds, notRestored, problems };
    const own = await storeRun(run, { ...outcome, handed });
    if (handed) session.pending.set(name, { own });
    return own;
}

const exists = (path: string): Promise<boolean> =>
    access(path).then(
        () => true,
        () => false,
    );

/** Where a call of several cases writes its record; a rehearsal's is no evidence. */
export const sessionRecord = (options: Arguments): string =>
    join(options.output, options.rehearsal ? 'rehearsal-session.json' : 'session.json');

/**
 * A folder with the records of an earlier run is refused: a case that does not run this time would
 * keep its old verdict, and a rehearsal leaves evidence alone.
 */
export async function makeFolder(options: Arguments, name: string): Promise<string> {
    const output = folderOf(options, name);
    const records = [join(output, 'judgement.json'), join(options.output, 'session.json')];
    if ((await Promise.all(records.map(exists))).some(Boolean)) {
        throw new Error('the output folder holds the records of an earlier run: take another one');
    }
    await mkdir(output, { recursive: true });
    return output;
}

/** The page of the case before, when this one is to take it over. */
function takeHanded(session: Session, linked: boolean): Handed | undefined {
    const handed = linked ? session.handed : undefined;
    if (handed) session.handed = undefined;
    return handed;
}

async function steps(session: Session, run: Run, entry: CaseEntry, mayHand: boolean) {
    const ready = mayHand ? () => notReady(session, run) : null;
    const item = { steps: entry.test.steps, name: entry.name };
    try {
        return await drive(run, () => ownSteps<Handed>(run, item, ready));
    } catch (error) {
        return { failure: (error as Error).message };
    }
}

/** Ends the session when the browser is gone: no later case could open its page. */
export function reachable(session: Session): void {
    if (session.browser?.context.browser()?.isConnected() === false) {
        throw new Error('the browser cannot be reached');
    }
}

async function runCase(
    session: Session,
    entry: Listed,
    { start, mayHand }: Parameters<Runner['run']>[1],
): ReturnType<Runner['run']> {
    const { attached } = session;
    const output = folderOf(session.options, entry.name);
    // What a killed run or the case before needed is no use by this case.
    attached?.usage.begin();
    reachable(session);
    const handedPage = takeHanded(session, start === 'linked');
    const run = await newRun(session, { test: entry.test, handed: handedPage, output });
    const beside: string[] = [];
    if (start === 'fresh') await noted(beside, keepAwake(session, entry.test));
    // A rehearsal times an ending too, to show a missing exit or link end.
    const samples = !session.options.rehearsal && hasSamples(entry.test);
    const timed = attached && (entry.test.times === true || samples);
    const timing = timed ? await noted(beside, startTiming(attached, realClock)) : null;
    const began = realClock.now();
    const done: { given?: Handed; notHanded?: string; failure?: string } = await steps(
        session,
        run,
        entry,
        mayHandOn(mayHand, beside),
    );
    session.handed = done.given;
    clock.resume();
    await run.cleanUp();
    const cleanedAt = realClock.now();
    const times = entry.test.times === true ? timing : null;
    const observed = { output, timing: times, cleanedAt };
    const problems = [...beside, ...(await endObservation(session, run, observed))];
    if (attached) problems.push(...(await settle(attached.phones)));
    if (timing && !entry.test.times) {
        await noted(problems, writeClocks(session, output, timing));
    }
    const handed = done.given !== undefined;
    const notRestored = handed ? [] : await restore(session);
    if (done.failure) say(session, done.failure);
    const seconds = (cleanedAt - began) / 1000;
    const record = { entry, run, output, handed, problems, notRestored, seconds };
    const store = session.options.rehearsal ? rehearsed : recorded;
    const clean = await store(session, record);
    return { clean, handed, notHanded: done.notHanded, notRestored, seconds };
}

export function caseRunner(session: Session): Runner {
    return {
        run: (entry, options) =>
            runCase(
                session,
                session.cases.find((one) => one.name === entry.name) as Listed,
                options,
            ),
        settleEnding: async (name, ending) => {
            const pending = session.pending.get(name);
            if (!pending) return;
            if (!session.options.rehearsal) {
                const output = folderOf(session.options, name);
                await settleJudgement(output, pending.own, ending);
            } else if (ending.clean && pending.rehearsal) {
                await keep(pending.rehearsal.id);
            }
        },
        stopped: () => session.stopped,
        end: async () => {
            const { handed } = session;
            session.handed = undefined;
            await handed?.page.close().catch(() => undefined);
        },
    };
}

/** A second signal does not wait for the restore; the next run does it. */
export function stop(session: Session): void {
    session.stopped = true;
    clock.stop();
    process.once('SIGINT', () => {
        endStarted();
        process.exit(130);
    });
}

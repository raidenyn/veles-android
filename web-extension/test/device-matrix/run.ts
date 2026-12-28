// The driver of the device matrix: it runs one case against the unmodified built extension and
// writes what crossed the port, redacted. Raw messages stay in its memory. Test tool, not product
// code. Usage: see README.md.

import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { attach, launch, type Browser } from './browser.ts';
import { checkCase, fixedSeconds, type Case, type Platform, type Step } from './case.ts';
import { configSecrets } from './config.ts';
import { endStarted } from './computer.ts';
import { onSignals, settle, type Place } from './outside.ts';
import { fileStore, mayRun } from './rehearsal.ts';
import {
    endTiming,
    hasSamples,
    offsets,
    startTiming,
    storeLocked,
    type Timing,
} from './run-times.ts';
import {
    devices,
    hold,
    identityOf,
    loadConfig,
    browserUp,
    startTunnel,
    usedBy,
    type Attached,
    type Loaded,
} from './setup-run.ts';
import { Run, type Options } from './steps.ts';
import { storeRehearsal, storeRun, withoutSecrets } from './store.ts';
import { uncounted } from './uses.ts';
import { realClock, stoppable } from './waits.ts';

const USAGE =
    'usage: run.ts <case.json> <output folder> [--computer windows|macos] [--rehearse] ' +
    '[--fake-host] [--no-tap]';

interface Arguments extends Options {
    casePath: string;
    computer: Platform | null;
    command: string;
}

function parse(args: string[]): Arguments {
    const at = args.indexOf('--computer');
    const computer = at < 0 ? null : (args[at + 1] as Platform);
    if (computer !== null && computer !== 'windows' && computer !== 'macos') throw new Error(USAGE);
    const rest = args.filter((_, index) => at < 0 || (index !== at && index !== at + 1));
    const [casePath, output] = rest.filter((arg) => !arg.startsWith('--'));
    if (casePath === undefined || output === undefined) throw new Error(USAGE);
    return {
        casePath,
        output,
        computer,
        tap: !args.includes('--no-tap'),
        fakeHost: args.includes('--fake-host'),
        rehearsal: args.includes('--rehearse'),
        command: `npm run device-matrix -- ${args.filter((a) => a !== '--rehearse').join(' ')}`,
    };
}

/** Ctrl+C stops it, which ends every wait; the run then puts the devices back as after a failure. */
const clock = stoppable(realClock);

/** Prints a problem without the ids and codes of the run. */
function say(session: Session, message: string): void {
    const config = session.loaded ? configSecrets(session.loaded.config) : [];
    console.error(withoutSecrets(message, [...(session.run?.secrets ?? []), ...config]));
}

/** Everything that a run holds and has to give back. */
interface Session {
    options: Arguments;
    test: Case;
    caseText: string;
    loaded: Loaded | null;
    run?: Run;
    attached?: Attached;
    browser?: Browser;
    /** Ends of what was started, last started first. */
    closing: (() => unknown)[];
    notRestored: string[];
}

/** The opposite of a change, done as a step. */
async function act(session: Session, step: Step): Promise<void> {
    const { attached, run } = session;
    if (!attached) throw new Error('no devices');
    if (step.do === 'phone') {
        await attached.phones[step.phone ?? 'a'].run(step.action ?? '', step.value);
    } else if (step.do === 'computer') {
        await attached.devices.computer.run(step.action ?? '', step.value);
        if (step.action === 'startBrowser') await run?.reattach();
    } else if (run) {
        await run.opposite(step);
    } else {
        throw new Error('no browser');
    }
}

async function recover(session: Session, place: Place): Promise<void> {
    if (!session.attached) return;
    const { done, left } = await session.attached.opposites.recover(place);
    if (done.length > 0) console.log(`put back what the last run left: ${done.join(', ')}`);
    if (left.length > 0) throw new Error(`cannot put back: ${left.join(', ')}`);
}

/** Holds the devices, attaches the browser and puts back what a killed run left. */
async function open(session: Session): Promise<Run> {
    const { options, loaded } = session;
    session.closing.push((await hold(loaded)).release);
    if (loaded) {
        session.closing.push(startTunnel(loaded));
        const secret = (text: string) => session.run?.secrets.add(text);
        session.attached = devices(loaded, clock, secret, (step) => act(session, step));
        // Before the browser is awaited: a killed run may have left it closed.
        await recover(session, 'phones and computer');
        await browserUp(loaded, clock);
    }
    const pc = loaded?.config.computers[loaded.platform];
    const endpoint = pc?.cdp ?? process.env.VELES_BROWSER_CDP;
    const connect = () =>
        endpoint === undefined ? launch(options.fakeHost) : attach(endpoint, pc?.extensionId);
    const browser = await connect();
    session.browser = browser;
    const run = new Run(browser, options, {
        devices: session.attached?.devices,
        usage: session.attached?.usage,
        clock,
        attach: async () => (session.browser = await connect()),
    });
    session.run = run;
    for (const secret of session.test.secrets ?? []) run.secrets.add(secret);
    for (const secret of loaded ? configSecrets(loaded.config) : []) run.secrets.add(secret);
    await run.prepare();
    await recover(session, 'browser');
    return run;
}

/** Refuses a long run without a passed rehearsal; returns the identity of this setup. */
async function gate(session: Session, run: Run): Promise<string | null> {
    const { options, loaded, attached, test, caseText } = session;
    let id: string | null = null;
    if (loaded && attached) {
        const page = await run.newExtensionPage('options.html');
        const version = session.browser?.context.browser()?.version() ?? '';
        const setup = { test, caseText, tap: options.tap, loaded, attached };
        const input = { ...setup, page, browser: version };
        id = await identityOf(input);
        await page.close();
    }
    if (options.rehearsal) return id;
    const refusal = mayRun({
        seconds: fixedSeconds(test),
        fakeHost: options.fakeHost,
        realDevices: loaded !== null || process.env.VELES_BROWSER_CDP !== undefined,
        known: id !== null && (await fileStore(process.env, homedir()).has(id)),
        command: options.command,
    });
    if (refusal !== null) {
        const why = loaded ? '' : ' (the installed builds cannot be read without --computer)';
        throw new Error(`${refusal}${why}`);
    }
    return id;
}

async function drive(run: Run, steps: Step[]): Promise<void> {
    let reading = true;
    // Five times a second, while the steps run.
    const reader = (async () => {
        while (reading) {
            await run.readPage();
            await delay(200);
        }
    })();
    try {
        await run.steps(steps);
    } finally {
        await run.readPage();
        reading = false;
        await reader;
    }
}

/** The phones start awake and stay so, except in a case that locks one. */
async function keepAwake(session: Session): Promise<void> {
    if (!session.attached) return;
    const { a, b } = session.attached.phones;
    await a.wake();
    await b.wake();
    if (session.test.steps.some((step) => step.action === 'lock')) return;
    await a.keepAwake();
    await b.keepAwake();
}

/** The end of the observation; a run that failed has its observer ended only. */
async function endObservation(
    session: Session,
    run: Run,
    timing: Timing | null,
    cleanedAt: number,
): Promise<string[]> {
    const { attached, options } = session;
    if (!attached) return [];
    try {
        if (timing && run.completed) {
            const ending = {
                output: options.rehearsal ? null : options.output,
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

async function restore(session: Session): Promise<void> {
    const { attached } = session;
    if (!attached) return;
    clock.resume();
    await settle(attached.phones);
    session.notRestored = await attached.opposites.restore();
    if (session.notRestored.length > 0) {
        console.error(`NOT put back: ${session.notRestored.join(', ')}`);
    }
}

/** Runs the steps and everything after them; returns whether the run is clean. */
async function execute(session: Session, run: Run): Promise<boolean> {
    const { options, test, attached } = session;
    const id = await gate(session, run);
    // What a killed run needed is not a use by this case.
    run.usage.begin();
    await keepAwake(session);
    // A rehearsal times an ending too, to show a missing exit or link end.
    const samples = !options.rehearsal && hasSamples(test);
    const timed = attached && (test.times === true || samples);
    const timing = timed ? await startTiming(attached, realClock) : null;
    const began = realClock.now();
    let failure: unknown = null;
    try {
        await drive(run, test.steps);
    } catch (error) {
        failure = error;
    }
    clock.resume();
    await run.cleanUp();
    const cleanedAt = realClock.now();
    const times = test.times === true ? timing : null;
    const problems = await endObservation(session, run, times, cleanedAt);
    if (attached) problems.push(...(await settle(attached.phones)));
    if (timing && !test.times) await writeClocks(session, timing);
    await restore(session);
    if (failure) say(session, (failure as Error).message);
    const clean = await store(session, run, problems, (cleanedAt - began) / 1000);
    if (options.rehearsal && clean && id !== null) return keepRehearsal(session, run, id);
    return clean;
}

/** A passed rehearsal is kept only when its identity counts every file that the case ran. */
async function keepRehearsal(session: Session, run: Run, id: string): Promise<boolean> {
    const { test, loaded } = session;
    const extra = loaded ? uncounted(usedBy(test, loaded.platform), run.usage.files()) : [];
    for (const file of extra)
        say(session, `the rehearsal used a file that is not counted: ${file}`);
    if (extra.length > 0) return false;
    await fileStore(process.env, homedir()).add(id, { passed: true });
    return true;
}

async function writeClocks(session: Session, timing: Timing): Promise<void> {
    if (!session.attached) return;
    const after = await offsets(session.attached, realClock);
    const text = JSON.stringify({ before: timing.before, after }, null, 4);
    await writeFile(join(session.options.output, 'clock.json'), `${text}\n`);
}

async function store(
    session: Session,
    run: Run,
    found: string[],
    seconds: number,
): Promise<boolean> {
    const { options, test, notRestored } = session;
    const { output, tap } = options;
    if (options.rehearsal) {
        const passed = run.completed && notRestored.length === 0 && found.length === 0;
        for (const problem of found) say(session, problem);
        await storeRehearsal(run, output, passed, notRestored);
        return passed;
    }
    const locked = hasSamples(test) ? await storeLocked(output, run.entries) : [];
    const problems = [...found, ...locked];
    for (const problem of problems) say(session, problem);
    return storeRun(run, { output, tap, test, seconds, notRestored, problems });
}

async function close(session: Session): Promise<void> {
    await session.browser?.close().catch(() => undefined);
    for (const end of session.closing.splice(0).reverse()) await end();
}

/** A rehearsal leaves older evidence alone. */
async function refuseEvidence(options: Arguments): Promise<void> {
    if (!options.rehearsal) return;
    const taken = await access(join(options.output, 'judgement.json')).then(
        () => true,
        () => false,
    );
    if (taken) throw new Error('the output folder holds a judgement.json: take another one');
}

async function prepare(args: string[]): Promise<Session | null> {
    const options = parse(args);
    const caseText = await readFile(options.casePath, 'utf8');
    const test = JSON.parse(caseText) as Case;
    const problems = checkCase(test, options.computer, { tap: options.tap });
    if (problems.length > 0) {
        console.error(problems.join('\n'));
        return null;
    }
    await refuseEvidence(options);
    await mkdir(options.output, { recursive: true });
    const loaded = await loadConfig(options.computer);
    return { options, test, caseText, loaded, closing: [], notRestored: [] };
}

/** A broken case file is named; the parser's message would quote from it. */
async function prepared(args: string[]): Promise<Session | null> {
    try {
        return await prepare(args);
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        console.error('the case file is not valid JSON');
        return null;
    }
}

async function main(): Promise<void> {
    const session = await prepared(process.argv.slice(2));
    if (!session) {
        process.exitCode = 1;
        return;
    }
    let stopped = false;
    const off = onSignals(process, () => {
        stopped = true;
        clock.stop();
        // A second signal does not wait for the restore; the next run does it.
        process.once('SIGINT', () => {
            endStarted();
            process.exit(130);
        });
        return Promise.resolve();
    });
    let clean = false;
    try {
        clean = await execute(session, await open(session));
    } catch (error) {
        say(session, (error as Error).message);
    } finally {
        await restore(session);
        await close(session);
        off();
    }
    if (stopped) process.exit(130);
    const name = session.options.rehearsal ? 'rehearsal passed' : 'clean';
    console.log(clean ? name : 'NOT clean: see the output folder');
    if (!clean) process.exitCode = 1;
}

await main();

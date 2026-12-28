// Runs device cases: `run.ts <case.json>... <output folder> [options]`.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { attach, launch } from './browser.ts';
import {
    clock,
    caseRunner,
    gate,
    makeFolder,
    newRun,
    restore,
    say,
    sessionRecord,
    stop,
    type Session,
} from './case-run.ts';
import { parse, readCases, type Arguments } from './case-list.ts';
import type { Step } from './case.ts';
import { onSignals, type Place } from './outside.ts';
import { runSession, type CaseResult } from './session.ts';
import { browserUp, devices, hold, loadConfig, startTunnel } from './setup-run.ts';
import { TapReports } from './tap-reports.ts';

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
async function open(session: Session): Promise<void> {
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
    session.connect = () =>
        endpoint === undefined ? launch(options.fakeHost) : attach(endpoint, pc?.extensionId);
    session.browser = await session.connect();
    const run = await newRun(session);
    await recover(session, 'browser');
    await gate(session, run);
}

async function close(session: Session): Promise<void> {
    await session.browser?.close().catch(() => undefined);
    for (const end of session.closing.splice(0).reverse()) await end();
}

/** The record of several cases, without private data. */
async function report(options: Arguments, results: CaseResult[]): Promise<void> {
    if (options.casePaths.length === 1) return;
    const started = results.filter((result) => result.start !== null).map((result) => result.name);
    const record = { cases: results, seconds: Math.round(process.uptime()), started };
    await writeFile(sessionRecord(options), `${JSON.stringify(record, null, 4)}\n`);
}

/** Says how the call ended; returns whether every case ran and is clean. */
function summary(options: Arguments, results: CaseResult[]): boolean {
    const clean = results.length > 0 && results.every((result) => result.verdict === 'clean');
    const name = options.rehearsal ? 'rehearsal passed' : 'clean';
    if (options.casePaths.length === 1) {
        console.log(clean ? name : 'NOT clean: see the output folder');
        return clean;
    }
    for (const result of results) {
        const why = result.verdict === 'clean' || !result.why ? '' : ` (${result.why})`;
        console.log(`${result.name}: ${result.verdict}${why}`);
    }
    const again = results.filter((result) => result.verdict !== 'clean').map((one) => one.name);
    console.log(clean ? name : `NOT clean, run again: ${again.join(' ')}`);
    return clean;
}

async function prepare(args: string[]): Promise<Session | null> {
    const options = parse(args);
    const { cases, problems } = await readCases(options);
    if (problems.length > 0) {
        console.error(problems.join('\n'));
        return null;
    }
    for (const { name } of cases) await makeFolder(options, name);
    const loaded = await loadConfig(options.computer);
    return {
        options,
        cases,
        loaded,
        taps: new TapReports(),
        closing: [],
        ids: new Map(),
        pending: new Map(),
        stopped: false,
    };
}

async function main(): Promise<void> {
    const session = await prepare(process.argv.slice(2));
    if (!session) {
        process.exitCode = 1;
        return;
    }
    const { options, cases } = session;
    const off = onSignals(process, () => {
        stop(session);
        return Promise.resolve();
    });
    let results: CaseResult[] = [];
    try {
        await open(session);
        results = await runSession(cases, caseRunner(session), (now) => report(options, now));
    } catch (error) {
        say(session, (error as Error).message);
    } finally {
        await restore(session);
        await close(session);
        off();
    }
    if (session.stopped) process.exit(130);
    if (!summary(options, results)) process.exitCode = 1;
}

await main();

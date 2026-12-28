// A list of cases, one after another, and the verdict of each. No browser and no file here, so
// that a made-up runner shows each path.

import type { Case, Step } from './case.ts';
import { ENDING, plan, type Start } from './session-plan.ts';

export interface CaseEntry {
    name: string;
    path: string;
    test: Case;
}

export interface CaseResult {
    name: string;
    verdict: 'clean' | 'not clean' | 'not run';
    start: Start | null;
    /** Why it started fresh, why it is not clean or why it did not run. */
    why?: string;
    /** The case that ran the ordinary ending of this one. */
    ending?: string;
    seconds: number;
}

export interface Runner {
    /** Runs one case. `mayHand` says that the next one could take the page. */
    run(
        entry: CaseEntry,
        options: { start: Start; mayHand: boolean },
    ): Promise<{
        clean: boolean;
        handed: boolean;
        notHanded?: string;
        notRestored: string[];
        seconds: number;
    }>;
    /** Writes the verdict of a case again when the ending of its chain is known. */
    settleEnding(name: string, ending: { in: string; clean: boolean }): Promise<void>;
    stopped(): boolean;
    /** Closes a handed page that no case took. */
    end(): Promise<void>;
}

/** What `ownSteps` needs of a run. */
export interface Running<Given extends object> {
    steps(steps: Step[], options?: { last: boolean }): Promise<void>;
    handOver(name: string): Given | string;
    markHanded(): void;
}

interface State {
    /** The cases whose ending is still to come. */
    chain: CaseResult[];
    handed: boolean;
    notHanded?: string;
    /** Why no further case runs. */
    halt?: string;
}

/** The case that has just run shows the ending of the ones that handed their pages on to it. */
async function settle(state: State, last: CaseResult, runner: Runner): Promise<void> {
    const clean = last.verdict === 'clean';
    for (const result of state.chain.splice(0)) {
        result.ending = last.name;
        if (!clean) {
            result.verdict = 'not clean';
            result.why = `the ending in ${last.name} was not clean`;
        }
        await runner.settleEnding(result.name, { in: last.name, clean });
    }
}

function whyFresh(state: State, entry: CaseEntry, first: boolean): string {
    if (first) return entry.test.fresh ?? 'the first case';
    return state.notHanded ?? entry.test.fresh ?? 'the case before did not hand its page on';
}

async function runOne(
    state: State,
    runner: Runner,
    entry: CaseEntry,
    { start, mayHand, first }: { start: Start; mayHand: boolean; first: boolean },
): Promise<CaseResult> {
    const why = start === 'fresh' ? whyFresh(state, entry, first) : undefined;
    const result: CaseResult = { name: entry.name, verdict: 'not clean', start, seconds: 0 };
    if (why !== undefined) result.why = why;
    try {
        const outcome = await runner.run(entry, { start, mayHand });
        result.verdict = outcome.clean ? 'clean' : 'not clean';
        result.seconds = outcome.seconds;
        state.handed = outcome.handed;
        state.notHanded = outcome.notHanded;
        if (outcome.notRestored.length > 0) {
            state.halt = `not put back: ${outcome.notRestored.join(', ')}`;
        }
    } catch (error) {
        state.handed = false;
        state.halt = (error as Error).message;
        result.why = state.halt;
    }
    return result;
}

/** The steps of one case. With `mayHand` the ordinary ending waits until the page cannot be given. */
export async function ownSteps<Given extends object>(
    run: Running<Given>,
    { steps, name }: { steps: Step[]; name: string },
    /** Why the page cannot be handed on, or null. */
    ready: (() => Promise<string | null>) | null,
): Promise<{ given?: Given; notHanded?: string }> {
    if (ready === null) {
        await run.steps(steps);
        return {};
    }
    await run.steps(steps.slice(0, -ENDING.length), { last: false });
    // `handOver` comes last, because it takes the page away.
    const given = (await ready()) ?? run.handOver(name);
    if (typeof given === 'string') {
        await run.steps(steps.slice(-ENDING.length), { last: true });
        return { notHanded: given };
    }
    run.markHanded();
    return { given };
}

/** The results as they stand: a case whose ending is still to come is not clean yet. */
const asYet = (state: State, results: CaseResult[]): CaseResult[] =>
    results.map((result) =>
        state.chain.includes(result)
            ? { ...result, verdict: 'not clean', why: 'its ending has not run yet' }
            : result,
    );

export async function runSession(
    entries: CaseEntry[],
    runner: Runner,
    report: (results: CaseResult[]) => Promise<void> = async () => undefined,
): Promise<CaseResult[]> {
    const planned = plan(entries.map((entry) => entry.test));
    const state: State = { chain: [], handed: false };
    const results: CaseResult[] = [];
    try {
        for (const [index, entry] of entries.entries()) {
            if (runner.stopped()) state.halt ??= 'the session was stopped';
            if (state.halt !== undefined) {
                const missed = { verdict: 'not run' as const, start: null, why: state.halt };
                results.push({ name: entry.name, ...missed, seconds: 0 });
                continue;
            }
            const start = state.handed && planned[index] === 'linked' ? 'linked' : 'fresh';
            const mayHand = planned[index + 1] === 'linked';
            const result = await runOne(state, runner, entry, {
                start,
                mayHand,
                first: index === 0,
            });
            results.push(result);
            if (state.handed) state.chain.push(result);
            else await settle(state, result, runner);
            await report(asYet(state, results));
        }
    } finally {
        await runner.end();
    }
    for (const result of state.chain) {
        result.verdict = 'not clean';
        result.why = 'its ending did not run';
    }
    await report(results);
    return results;
}

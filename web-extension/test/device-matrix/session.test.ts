import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Case } from './case.ts';
import { ownSteps, runSession, type CaseEntry, type Running, type Runner } from './session.ts';
import type { Start } from './session-plan.ts';

const load = (name: string): Case =>
    JSON.parse(readFileSync(join(import.meta.dirname, 'cases', `${name}.json`), 'utf8')) as Case;

const entry = (name: string, file = 'delivery'): CaseEntry => ({
    name,
    path: `${name}.json`,
    test: load(file),
});

type Outcome = Partial<Awaited<ReturnType<Runner['run']>>>;

/** A runner that hands a page whenever it may, unless a case's outcome says otherwise. */
function made(outcomes: Record<string, Outcome> = {}, stopAfter?: string) {
    const starts: string[] = [];
    const settled: [string, { in: string; clean: boolean }][] = [];
    let ends = 0;
    let stopped = false;
    const runner: Runner = {
        run: async (item, { start, mayHand }: { start: Start; mayHand: boolean }) => {
            starts.push(`${item.name} ${start} ${mayHand ? 'may hand' : 'ends'}`);
            if (item.name === stopAfter) stopped = true;
            return {
                clean: true,
                handed: mayHand,
                notRestored: [],
                seconds: 1,
                ...outcomes[item.name],
            };
        },
        settleEnding: async (name, ending) => void settled.push([name, ending]),
        stopped: () => stopped,
        end: async () => void (ends += 1),
    };
    return { runner, starts, settled, ends: () => ends };
}

const three = [entry('one'), entry('two'), entry('three')];
const verdicts = (results: { verdict: string }[]) => results.map((result) => result.verdict);

describe('runSession', () => {
    it('starts the second linked case on the page of the first', async () => {
        const { runner, starts } = made();
        await runSession(three, runner);
        expect(starts).toEqual(['one fresh may hand', 'two linked may hand', 'three linked ends']);
    });

    it('starts fresh when the page was not handed on, and says why', async () => {
        const { runner, starts } = made({ one: { handed: false, notHanded: 'two pages' } });
        const results = await runSession(three, runner);
        expect(starts[1]).toBe('two fresh may hand');
        expect(results[1].why).toBe('two pages');
    });

    it('makes an earlier case clean only with the clean ending of its chain', async () => {
        const clean = made();
        const good = await runSession(three, clean.runner);
        expect(verdicts(good)).toEqual(['clean', 'clean', 'clean']);
        expect(good.map((result) => result.ending)).toEqual(['three', 'three', undefined]);
        expect(clean.settled).toEqual([
            ['one', { in: 'three', clean: true }],
            ['two', { in: 'three', clean: true }],
        ]);
    });

    it('makes the earlier cases of a chain not clean when a later one fails', async () => {
        const { runner, settled } = made({ three: { clean: false, handed: false } });
        const results = await runSession(three, runner);
        expect(verdicts(results)).toEqual(['not clean', 'not clean', 'not clean']);
        expect(results[0].why).toBe('the ending in three was not clean');
        expect(settled.map(([, ending]) => ending.clean)).toEqual([false, false]);
    });

    it('keeps a case that handed its page on not clean when its own part was not', async () => {
        const { runner } = made({ one: { clean: false } });
        expect(verdicts(await runSession(three, runner))).toEqual(['not clean', 'clean', 'clean']);
    });

    it('starts fresh after a failed case and goes on', async () => {
        const { runner, starts } = made({ two: { clean: false, handed: false } });
        const results = await runSession(three, runner);
        expect(starts[2]).toBe('three fresh ends');
        expect(verdicts(results)).toEqual(['not clean', 'not clean', 'clean']);
    });

    it('closes a handed page that no case took', async () => {
        const { runner, ends } = made({}, 'one');
        const results = await runSession(three, runner);
        expect(ends()).toBe(1);
        expect(verdicts(results)).toEqual(['not clean', 'not run', 'not run']);
        expect(results[0].why).toBe('its ending did not run');
    });

    // A killed session leaves the last report behind.
    it('never reports a case clean before its ending has run', async () => {
        const { runner } = made();
        const reports: string[][] = [];
        await runSession(three, runner, async (results) => void reports.push(verdicts(results)));
        expect(reports.slice(0, 2)).toEqual([['not clean'], ['not clean', 'not clean']]);
        expect(reports.at(-1)).toEqual(['clean', 'clean', 'clean']);
    });

    it('runs nothing more when something is not put back', async () => {
        const { runner } = made({ one: { handed: false, clean: false, notRestored: ['radioOn'] } });
        const results = await runSession(three, runner);
        expect(verdicts(results)).toEqual(['not clean', 'not run', 'not run']);
        expect(results[2].why).toBe('not put back: radioOn');
    });

    it('runs nothing more when the runner itself fails', async () => {
        const { runner } = made();
        const failing: Runner = { ...runner, run: () => Promise.reject(new Error('no browser')) };
        const results = await runSession(three, failing);
        expect(verdicts(results)).toEqual(['not clean', 'not run', 'not run']);
        expect(results[0].why).toBe('no browser');
    });

    it('gives one case the same path as before', async () => {
        const { runner, starts, settled } = made();
        const results = await runSession([entry('one')], runner);
        expect(starts).toEqual(['one fresh ends']);
        expect(results[0]).not.toHaveProperty('ending');
        expect(settled).toEqual([]);
    });
});

describe('ownSteps', () => {
    const test = load('delivery');
    const item = { steps: test.steps, name: 'one' };

    function running(given: object | string, failing?: number) {
        const parts: number[] = [];
        let marked = false;
        const run: Running<object> = {
            steps: async (steps) => {
                parts.push(steps.length);
                if (parts.length === failing) throw new Error('a connect was posted');
            },
            handOver: () => given,
            markHanded: () => void (marked = true),
        };
        return { run, parts, marked: () => marked };
    }

    it('runs every step at once when the page is not to be handed on', async () => {
        const { run, parts } = running({});
        expect(await ownSteps(run, item, null)).toEqual({});
        expect(parts).toEqual([test.steps.length]);
    });

    it('gives the page without the ordinary ending', async () => {
        const { run, parts, marked } = running({ page: 1 });
        const done = await ownSteps(run, item, async () => null);
        expect(done.given).toEqual({ page: 1 });
        expect(parts).toEqual([test.steps.length - 6]);
        expect(marked()).toBe(true);
    });

    it.each<[string, object | string, string | null]>([
        ['a phone is not connected', {}, 'a phone is not connected'],
        ['the page cannot be taken', 'a phone is not connected', null],
    ])('lets a case end on its own page when %s', async (_, given, ready) => {
        const { run, parts, marked } = running(given);
        const done = await ownSteps(run, item, async () => ready);
        expect(done).toEqual({ notHanded: 'a phone is not connected' });
        expect(parts).toEqual([test.steps.length - 6, 6]);
        expect(marked()).toBe(false);
    });

    it('fails a case whose own ending fails after the page was not taken', async () => {
        const { run, marked } = running('two pages', 2);
        await expect(ownSteps(run, item, async () => null)).rejects.toThrow('connect');
        expect(marked()).toBe(false);
    });
});

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { checkCase, type Case, type Step } from '../case.ts';
import { lostSteps, type OldPause, type Replaced } from './compare.ts';

const pause = (seconds: number, steps: Partial<Step>[] = [], disturbs = false): OldPause => ({
    seconds,
    steps,
    disturbs,
});

const PAUSES: Record<string, OldPause> = {
    connected: pause(25),
    after: pause(30),
    send_b: pause(5),
    kill_host: pause(0, [{ do: 'computer', action: 'killHost' }], true),
    restore_host: pause(0, [{ do: 'computer', action: 'restoreHost' }]),
    trace_on: pause(0),
};

const held = (text: string): Step => ({ do: 'pause', text });
const delay = (seconds: number, since?: string): Step => ({
    do: 'delay',
    seconds,
    since,
    reason: 'r',
});
const quiet = (seconds: number, since?: string): Step => ({
    do: 'quiet',
    seconds,
    since,
    reason: 'r',
});
const mark = (text: string): Step => ({ do: 'mark', text });
const click = (action: string): Step => ({ do: 'click', action });
const open: Step = { do: 'open' };
const kill: Step = { do: 'computer', action: 'killHost' };

function lost(
    before: Step[],
    after: Step[],
    how: { disturbed?: boolean; replaced?: Replaced[]; times?: boolean } = {},
): string[] {
    const next: Case = { steps: after, times: how.times };
    return lostSteps({ steps: before }, next, PAUSES, {
        platform: 'windows',
        disturbed: how.disturbed ?? false,
        replaced: how.replaced ?? [],
    });
}

describe('lostSteps', () => {
    it('finds nothing in equal cases', () => {
        const steps = [open, click('retry'), { do: 'event', type: 'ready', port: 2 }];
        expect(lost(steps, steps)).toEqual([]);
    });

    it('names a lost event', () => {
        const event: Step = { do: 'event', type: 'ready', port: 2 };
        expect(lost([open, event], [open])).toHaveLength(1);
    });

    it('names a swapped order', () => {
        expect(lost([open, click('retry')], [click('retry'), open])).toHaveLength(1);
    });

    it('lets the preparation get shorter', () => {
        expect(lost([open, held('connected')], [open, { do: 'phones', connected: 2 }])).toEqual([]);
    });

    it('keeps the wait after a killed host', () => {
        const before = [open, held('kill_host'), held('after')];
        expect(lost(before, [open, kill, quiet(20)])).toHaveLength(1);
        expect(lost(before, [open, kill, quiet(30)])).toEqual([]);
    });

    it('keeps the waits after a disconnect', () => {
        const before = [click('disconnect'), held('after'), held('after')];
        expect(lost(before, [click('disconnect'), quiet(20)])).toHaveLength(1);
        expect(lost(before, [click('disconnect'), quiet(60)])).toEqual([]);
    });

    it('keeps the wait after a restored host in a disturbed case', () => {
        const before = [click('retry'), held('restore_host'), held('connected')];
        const after = [click('retry'), { do: 'computer', action: 'restoreHost' }];
        expect(lost(before, after)).toHaveLength(1);
        expect(lost(before, [...after, delay(25)])).toEqual([]);
    });

    it('names a dropped action', () => {
        expect(lost([held('kill_host')], [open])).toHaveLength(1);
    });

    it('counts nothing for a mark of an earlier place', () => {
        const before = [click('retry'), click('a'), held('after'), held('after')];
        const after = [click('retry'), mark('m'), click('a'), quiet(60, 'm')];
        expect(lost(before, after)).toHaveLength(1);
    });

    it('counts two waits from one mark once', () => {
        const before = [click('retry'), held('after'), held('after'), held('after'), held('after')];
        const after = [click('retry'), mark('m'), quiet(60, 'm'), quiet(60, 'm')];
        expect(lost(before, after)).toHaveLength(1);
    });

    it('counts the longer of a delay and a wait from a mark before it', () => {
        const before = [click('retry'), held('after'), held('connected')];
        const after = [click('retry'), mark('m'), delay(10), quiet(30, 'm')];
        expect(lost(before, after)).toHaveLength(1);
    });

    it('counts a wait from the ready that opens the place', () => {
        const ready: Step = { do: 'event', type: 'ready', port: 2 };
        const before = [click('retry'), ready, held('after')];
        expect(lost(before, [click('retry'), ready, quiet(30, 'ready')])).toEqual([]);
    });

    it('keeps the waits after an address of the other form', () => {
        const hint: Step = { do: 'setHint', row: 0, shape: 'macos' };
        const next: Step = { do: 'setHint', row: 'a', shape: 'other' };
        const before = [hint, open, held('after'), held('after')];
        expect(lost(before, [next, open])).toHaveLength(1);
    });

    it('keeps every wait of a case that begins disturbed', () => {
        expect(lost([open, held('after')], [open], { disturbed: true })).toHaveLength(1);
    });

    it('asks for the times where the old case recorded a trace', () => {
        expect(lost([held('trace_on')], [open])).toHaveLength(1);
        expect(lost([held('trace_on')], [open], { times: true })).toEqual([]);
    });

    it('reads row 0 as phone a, and no other difference of row', () => {
        const old: Step = { do: 'keepDevice', name: 'a', row: 0 };
        expect(lost([old], [{ ...old, row: 'a' }])).toEqual([]);
        expect(lost([old], [{ ...old, row: 'b' }])).toHaveLength(1);
    });

    it('tells the own form of address from the other', () => {
        const old: Step = { do: 'setHint', row: 0, shape: 'macos' };
        expect(lost([old], [{ do: 'setHint', row: 'a' }])).toHaveLength(1);
    });

    it('names a pause that the table does not know', () => {
        expect(lost([held('nap')], [open])).toEqual([expect.stringContaining('nap')]);
    });

    it('leaves out a replaced step only with a reason', () => {
        const before = [click('retry'), held('after')];
        const replaced = { at: 2, state: 'ready', reason: 'the state replaces it' };
        expect(lost(before, [click('retry')], { replaced: [replaced] })).toEqual([]);
        const bare = { ...replaced, reason: '' };
        expect(lost(before, [click('retry')], { replaced: [bare] })).toHaveLength(1);
    });

    it('takes another button for a replaced click that names it', () => {
        const replaced = { at: 1, state: 'open', reason: 'the panel has another button', as: 'b' };
        expect(lost([click('a')], [click('b')], { replaced: [replaced] })).toEqual([]);
        expect(lost([click('a')], [click('c')], { replaced: [replaced] })).toHaveLength(1);
    });

    it('does not count the wait after a posted code', () => {
        expect(lost([click('retry'), held('send_b')], [click('retry')])).toEqual([]);
    });
});

// The committed cases, each against the check of the tool and against the case it replaces.

const HERE = new URL('.', import.meta.url);
const REPOSITORY = new URL('../../../../', import.meta.url);
const read = <T>(url: URL): T => JSON.parse(readFileSync(url, 'utf8')) as T;
const NAMES = readdirSync(HERE).filter((name) => name.endsWith('.json'));
const load = (name: string): Case => read<Case>(new URL(name, HERE));

const act = (action: string): Partial<Step> => ({ do: 'computer', action });
const share = (phone: 'a' | 'b', on: boolean): Partial<Step> => ({
    do: 'phone',
    phone,
    action: on ? 'shareOn' : 'shareOff',
});
const app = (action: string): Partial<Step> => ({ do: 'phone', phone: 'a', action });
const posts = (phone: 'a' | 'b'): Partial<Step> => ({ do: 'code', phone });
const address = (holds?: boolean): Partial<Step> =>
    holds === undefined ? { do: 'address' } : { do: 'expectAddress', holds };
const burst = (phone: 'a' | 'b'): Partial<Step> => ({ do: 'phone', phone, action: 'burst' });
const waits = Object.fromEntries(
    [10, 15, 20, 30, 40, 45, 60].map((seconds) => [`wait${seconds}`, pause(seconds)]),
);

/** The pauses of the old case files: how long each script slept, and what it did. */
const SCRIPTS: Record<string, OldPause> = {
    ...waits,
    trace_on: pause(0),
    connected: pause(25),
    share_cycle: pause(5, [share('a', false), share('a', true)]),
    reconnected: pause(45),
    send_a: pause(5, [posts('a')]),
    send_b: pause(5, [posts('b')]),
    observe: pause(0, [act('observe')]),
    short: pause(2),
    ending_kill: pause(0, [act('killHost')], true),
    ending_browser: pause(3, [act('closeBrowser')], true),
    after: pause(30),
    settle: pause(5),
    stop_a: pause(0, [app('stopApp')], true),
    start_a: pause(0, [app('startApp')]),
    kill_host: pause(0, [act('killHost')], true),
    cycle_a: pause(0, [share('a', false), { do: 'delay', seconds: 5 }, share('a', true)], true),
    both_off: pause(0, [share('a', false), share('b', false)], true),
    b_on: pause(0, [share('b', true)]),
    a_on: pause(0, [share('a', true)]),
    hints_first: pause(0, [address()]),
    hints_same: pause(0, [address(true)]),
    hints_new: pause(0, [address(false)]),
    start_sending: pause(8, [burst('a'), burst('b')]),
    radio_off: pause(8, [act('radioOff')], true),
    radio_on: pause(40, [act('radioOn')]),
    radio_wait: pause(60),
    remove_host: pause(0, [act('removeHost')], true),
    restore_host: pause(0, [act('restoreHost')]),
};

/** A name that two scripts gave two lengths, per file. */
const PER_FILE: Record<string, Record<string, OldPause>> = {
    'held.json': {
        hold: pause(12, [{ do: 'computer', action: 'holdService', value: 'a' }], true),
        tried: pause(14),
        short: pause(1),
        tried2: pause(6),
        send_b: pause(6, [posts('b')]),
        release: pause(3, [act('releaseService')]),
        recovered: pause(30),
    },
};
for (const name of ['closeport', 'killhost', 'closetab', 'shutdown', 'browser'].map(
    (ending) => `close-${ending}`,
)) {
    PER_FILE[`${name}.json`] = { connected: pause(30) };
}

/** f4-stale read the stored address three times: at first, while failing and after the link. */
function named(before: Case): Case {
    const names = ['hints_first', 'hints_same', 'hints_new'];
    let at = 0;
    const steps = before.steps.map((step) =>
        step.do === 'pause' && step.text === 'hints' ? { ...step, text: names[at++] } : step,
    );
    return { ...before, steps };
}

const olds = (test: Case): string[] =>
    [test.from ?? []].flat().filter((from) => from.endsWith('.json'));

describe('the committed cases', () => {
    it.each(NAMES)('%s passes the check on each of its platforms', (name) => {
        const test = load(name);
        for (const platform of test.platforms ?? (['windows', 'macos'] as const)) {
            expect(checkCase(test, platform)).toEqual([]);
        }
        expect([test.from ?? []].flat()).not.toEqual([]);
        expect(test.checks?.length).toBeGreaterThan(0);
    });

    /** Old steps that the page no longer allows, each with why the new case differs. */
    const REPLACED: Record<string, Replaced[]> = {
        'radio-search2.json': [
            {
                at: 11,
                state: 'the search panel is open',
                reason: 'the panel has no pairing button, so the case closes it with close_search',
                as: 'close_search',
            },
        ],
    };

    const converted = NAMES.flatMap((name) => olds(load(name)).map((from) => [name, from]));

    it.each(converted)('%s loses nothing of %s', (name, from) => {
        const file = from.split('/').at(-1) ?? '';
        const lost = lostSteps(
            named(read<Case>(new URL(from, REPOSITORY))),
            load(name),
            { ...SCRIPTS, ...PER_FILE[file] },
            {
                platform: from.includes('/macos/') ? 'macos' : 'windows',
                disturbed: file === 'reopen.json',
                replaced: REPLACED[file] ?? [],
            },
        );
        expect(lost).toEqual([]);
    });
});

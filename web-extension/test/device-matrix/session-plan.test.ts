import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { fixedSeconds, LONG_RUN_SECONDS, type Case, type Step } from './case.ts';
import { freshProblems, handsOn, linked, plan } from './session-plan.ts';

const CASES = join(import.meta.dirname, 'cases');
const load = (name: string): Case =>
    JSON.parse(readFileSync(join(CASES, `${name}.json`), 'utf8')) as Case;

/** `delivery` with a change in its ordinary ending, which starts six steps before the end. */
const ending = (change: (tail: Step[]) => void): Case => {
    const test = load('delivery');
    const tail = test.steps.slice(-6);
    change(tail);
    return { ...test, steps: [...test.steps.slice(0, -6), ...tail] };
};

describe('linked', () => {
    it.each(['stop-app', 'delivery', 'kill-host', 'radio-links', 'copy'])(
        'holds for %s',
        (name) => {
            expect(linked(load(name))).toBe(true);
        },
    );

    it.each([
        'after-disconnect',
        'close-port',
        'kill-open',
        'expired-code',
        'locked-default-policy',
    ])('does not hold for %s', (name) => {
        expect(linked(load(name))).toBe(false);
    });

    it.each<[string, (tail: Step[]) => void]>([
        ['a window of 6 seconds', (tail) => (tail[2] = { ...tail[2], seconds: 6 })],
        ['a timeout', (tail) => (tail[1] = { ...tail[1], timeout: 1 })],
        ['a row', (tail) => (tail[0] = { ...tail[0], row: 1 })],
        ['a window that forbids nothing', (tail) => delete (tail[5] as Step).none],
    ])('does not hold for an ending with %s', (_, change) => {
        expect(linked(ending(change))).toBe(false);
    });
});

describe('handsOn', () => {
    it.each(['stop-app', 'delivery', 'kill-host', 'radio-pull'])('holds for %s', (name) => {
        expect(handsOn(load(name))).toBe(true);
    });

    it.each(['copy', 'toolbar'])('does not hold for %s', (name) => {
        expect(handsOn(load(name))).toBe(false);
    });

    it('does not hold for a case that removes a phone', () => {
        const test = load('delivery');
        test.steps.splice(3, 0, { do: 'click', action: 'ask_remove', row: 'a' });
        expect(handsOn(test)).toBe(false);
    });
});

describe('plan', () => {
    it('lets a case take over only from one that hands on', () => {
        expect(plan([load('delivery'), load('copy'), load('stop-app')])).toEqual([
            'fresh',
            'linked',
            'fresh',
        ]);
    });
});

describe('fresh', () => {
    const files = readdirSync(CASES).filter((file) => file.endsWith('.json'));

    it.each(files)('%s says it exactly when it cannot take a page over', (file) => {
        const name = file.replace('.json', '');
        expect(freshProblems(name, load(name))).toEqual([]);
    });
});

describe('the short contract cases', () => {
    it('runs smoke without a rehearsal, and hands its page on', () => {
        const smoke = load('smoke');
        expect(fixedSeconds(smoke)).toBeLessThan(LONG_RUN_SECONDS);
        expect([linked(smoke), handsOn(smoke)]).toEqual([true, true]);
    });

    it('takes a page over for pairing again, and does not hand it on', () => {
        const again = load('pair-again');
        expect([linked(again), handsOn(again)]).toEqual([true, false]);
    });
});

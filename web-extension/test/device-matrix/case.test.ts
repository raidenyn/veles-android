import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkCase, fixedSeconds, type Case, type Step } from './case.ts';

const wait = (seconds: number, extra: Partial<Step> = {}): Step => ({
    do: 'delay',
    seconds,
    reason: 'the delay is tested',
    ...extra,
});
const problems = (steps: Step[], platform: 'windows' | 'macos' = 'windows'): string[] =>
    checkCase({ steps }, platform);
const only = (steps: Step[]): string => {
    const found = problems(steps);
    expect(found).toHaveLength(1);
    return found[0];
};

describe('checkCase', () => {
    it('lists all problems together, with the step', () => {
        const found = problems([{ do: 'open' }, { do: 'klick' }, { do: 'click' }]);
        expect(found).toHaveLength(2);
        expect(found[0]).toMatch(/^step 2 \(klick\): unknown step/);
        expect(found[1]).toMatch(/^step 3 \(click\): .*action/);
    });

    it.each([
        [{ do: 'phone', phone: 'a', action: 'dance' }, /unknown action/],
        [{ do: 'computer', action: 'dance' }, /unknown action/],
        [{ do: 'open', text: 'x' }, /unknown field "text"/],
        [{ do: 'click', action: 7 }, /"action" must be/],
        [{ do: 'phone', phone: 'c', action: 'lock' }, /"phone" must be/],
        [{ do: 'delay', seconds: 3 }, /reason/],
        [{ do: 'quiet', seconds: 0, reason: 'x' }, /seconds/],
        [{ do: 'text', text: 'x', timeout: 330_001 }, /timeout/],
        [{ do: 'click', action: 'x', needsTime: true }, /needsTime/],
        [{ do: 'computer', action: 'clickToolbar' }, /number of clicks/],
        [{ do: 'computer', action: 'clickToolbar', value: '0' }, /number of clicks/],
        [{ do: 'toolbar', count: 0 }, /count/],
        [{ do: 'computer', action: 'replacedHosts' }, /number of hosts/],
        [{ do: 'text', text: '' }, /"text" must not be empty/],
        [{ do: 'quiet', seconds: 1, reason: 'x', none: ['conect'] }, /"none" must be/],
        [{ do: 'phoneState', phone: 'a', name: 'x', same: ['bnk'] }, /unknown field "same"/],
        [{ do: 'codeShown' }, /no earlier step made "last"/],
        [
            { do: 'expectState', phone: 'a', name: 'before', same: ['bank'] },
            /no earlier step made "before"/,
        ],
        [{ do: 'delay', seconds: 1, reason: 'x', since: 'start' }, /no earlier mark "start"/],
        [{ do: 'delay', seconds: 1, reason: 'x', since: 'ready' }, /ready/],
    ] as const)('reports %o', (step, message) => {
        expect(only([step as unknown as Step])).toMatch(message);
    });

    it.each([
        [{ do: 'expectState', phone: 'a', name: 'x' }, /"same" or "other"/],
        [{ do: 'expectState', phone: 'a', name: 'x', same: ['bnk'] }, /"same" must be/],
    ] as const)('reports a state check that checks nothing: %o', (step, message) => {
        const steps = [{ do: 'phoneState', phone: 'a', name: 'x' }, step] as unknown as Step[];
        expect(only(steps)).toMatch(message);
    });

    it('reports an action that the platform does not have', () => {
        expect(problems([{ do: 'computer', action: 'holdService' }], 'windows')).toEqual([]);
        expect(problems([{ do: 'computer', action: 'holdService' }], 'macos')[0]).toMatch(/macos/);
    });

    it('reports a platform that the case does not run on', () => {
        const test: Case = { steps: [{ do: 'open' }], platforms: ['windows'] };
        expect(checkCase(test, 'macos')[0]).toMatch(/does not run on macos/);
        expect(checkCase(test, null)).toEqual([]);
    });

    it('needs a fixed wait before needsTime', () => {
        const read: Step = { do: 'text', text: 'x', needsTime: true };
        expect(problems([read])[0]).toMatch(/needsTime/);
        expect(problems([wait(2), read])).toEqual([]);
    });

    it('lets a quiet window count from ready only right after it', () => {
        const ready: Step = { do: 'event', type: 'ready' };
        const quiet: Step = { do: 'quiet', seconds: 30, reason: 'x', since: 'ready' };
        expect(problems([ready, { do: 'phones', connected: 2 }, quiet])).toEqual([]);
        expect(problems([ready, { do: 'open' }, quiet])[0]).toMatch(/ready/);
    });

    it('refuses a mark that is used twice and named', () => {
        const mark: Step = { do: 'mark', text: 'm' };
        expect(problems([mark, mark, wait(3, { since: 'm' })])[0]).toMatch(/mark "m"/);
    });

    it('accepts every earlier case file', () => {
        const root = resolve(import.meta.dirname, '../../../docs/evidence/otp07-follow-up/cases');
        const bad: string[] = [];
        for (const platform of ['windows', 'macos'] as const) {
            const folder = join(root, platform);
            for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
                const test = JSON.parse(readFileSync(join(folder, file), 'utf8')) as Case;
                bad.push(...checkCase(test, platform).map((line) => `${file}: ${line}`));
            }
        }
        expect(bad).toEqual([]);
    });
});

describe('fixedSeconds', () => {
    it('adds delays and quiet windows', () => {
        const quiet: Step = { do: 'quiet', seconds: 30, reason: 'x' };
        expect(fixedSeconds({ steps: [wait(2), quiet] })).toBe(32);
    });

    it('counts the waits from one mark once', () => {
        const steps: Step[] = [
            { do: 'mark', text: 'm' },
            wait(10, { since: 'm' }),
            wait(40, { since: 'm' }),
        ];
        expect(fixedSeconds({ steps })).toBe(40);
    });

    it('adds up the windows from ready', () => {
        const ready: Step = { do: 'event', type: 'ready' };
        const quiet = (seconds: number, since?: string): Step => ({
            do: 'quiet',
            seconds,
            reason: 'x',
            since,
        });
        const steps = [quiet(30), ready, quiet(30, 'ready'), quiet(5), quiet(5)];
        expect(fixedSeconds({ steps })).toBe(70);
    });

    it('is unknown with a pause', () => {
        expect(fixedSeconds({ steps: [{ do: 'pause' }] })).toBe(Infinity);
    });
});

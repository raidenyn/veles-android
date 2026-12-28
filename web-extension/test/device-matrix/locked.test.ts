import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { lockedRecord, type Sample } from './locked.ts';

const MINUTE = 60_000;
const EVENT = { received: 20 * MINUTE, expires: 30 * MINUTE };

function sampleAt(minute: number, change: Partial<Sample> = {}): Sample {
    const held = minute >= 20 && minute < 30;
    return {
        sample: `minute-${minute}`,
        at: minute * MINUTE,
        unlocked: minute >= 26,
        pull: false,
        event: held ? EVENT : null,
        onPhone: held,
        shown: held && minute >= 26,
        blocked: held && minute < 26,
        connected: true,
        ...change,
    };
}

/** 33 samples, one a minute, with the pulls and the unlock of the run. */
function run(change: Record<number, Partial<Sample>> = {}): Sample[] {
    const special: Record<number, Partial<Sample>> = {
        0: { sample: 'start' },
        21: { sample: 'locked-pull', pull: true },
        26: { sample: 'unlock' },
        27: { sample: 'after-unlock', pull: true },
        31: { sample: 'after-expiry', pull: true },
    };
    return Array.from({ length: 33 }, (_, minute) =>
        sampleAt(minute, { ...special[minute], ...change[minute] }),
    );
}

function judged(samples: Sample[]): string {
    const file = join(mkdtempSync(join(tmpdir(), 'locked-')), 'run.json');
    writeFileSync(file, JSON.stringify(lockedRecord(samples)));
    const judge = new URL('../../../docs/checks/gate_c_timing.py', import.meta.url);
    try {
        return execFileSync('python3', ['-I', judge.pathname, file], { encoding: 'utf8' });
    } catch (error) {
        return (error as { stdout: string }).stdout;
    }
}

describe('lockedRecord', () => {
    it('gives a record that the timing check accepts', () => {
        expect(judged(run())).toContain('locked phone run: pass');
    });

    it('gives a refused record when the code showed before the unlock', () => {
        expect(judged(run({ 22: { shown: true } }))).toContain('a push was sent before');
    });

    it('refuses a pull of a page that was not connected', () => {
        expect(() => lockedRecord(run({ 27: { connected: false } }))).toThrow('after-unlock');
    });
});

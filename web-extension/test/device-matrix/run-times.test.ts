import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { endTiming } from './run-times.ts';
import type { Attached } from './setup-run.ts';
import type { Clock } from './waits.ts';

function handClock(): Clock {
    let now = 0;
    return {
        now: () => now,
        sleep: (ms) => {
            now += ms;
            return Promise.resolve();
        },
    };
}

const phone = { clock: () => Promise.resolve(0), traceKinds: () => Promise.resolve([]) };
const computer = {
    clock: () => Promise.resolve(0),
    hostExits: () => [],
    endObserver: () => Promise.resolve([]),
};
const attached = { phones: { a: phone, b: phone }, devices: { computer } } as unknown as Attached;

const folders: string[] = [];
afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function end(output: string | null): Promise<string[]> {
    const clock = handClock();
    const timing = { before: {} };
    return endTiming({ output, attached, clock, timing, cleanedAt: 0, log: [] });
}

describe('endTiming', () => {
    it('writes the times of a run and names what is missing', async () => {
        const output = await mkdtemp(join(tmpdir(), 'times-'));
        folders.push(output);
        expect(await end(output)).toContain('no link end of phone a');
        expect(await readdir(output)).toContain('times.json');
    });

    it('names what is missing in a rehearsal and writes no times', async () => {
        const problems = await end(null);
        expect(problems).toContain('the observer saw no host');
        expect(problems).toContain('no link end of phone b');
    });
});

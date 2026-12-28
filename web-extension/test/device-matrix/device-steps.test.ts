import type { Page } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { STEPS, type Step } from './case.ts';
import { Codes } from './codes.ts';
import { DeviceSteps, type Devices } from './device-steps.ts';
import { STEP_MODULES, Usage } from './load.ts';
import type { Phone } from './phone.ts';
import { Run } from './steps.ts';
import type { Clock } from './waits.ts';

const TRUST = 'veles.trust.v1';
const SETTINGS = 'veles.settings.v1';
const ON = { version: 1, automaticCopy: true };

afterEach(() => vi.unstubAllGlobals());

type Fields = Awaited<ReturnType<Phone['state']>>;

/** A run whose page works on a storage in memory. `onSleep` is what happens while it waits. */
function setup(items: Record<string, unknown>, phones: Partial<Record<'a' | 'b', object>> = {}) {
    const storage = {
        get: async (key: string) => ({ [key]: items[key] }),
        set: vi.fn(async (values: Record<string, unknown>) => void Object.assign(items, values)),
    };
    vi.stubGlobal('chrome', { storage: { local: storage } });
    const noButton = { first: () => ({ getAttribute: async () => null }) };
    const row = { locator: () => noButton };
    const page = {
        evaluate: async (work: (arg: unknown) => unknown, arg: unknown) => work(arg),
        close: async () => undefined,
        locator: () => ({
            nth: () => row,
            allInnerTexts: async () => [],
            innerText: async () => '',
        }),
        innerText: async () => '',
    } as unknown as Page;
    let now = 0;
    const hooks = { onSleep: (): void => undefined };
    const clock: Clock = {
        now: () => now,
        sleep: async (ms) => {
            now += ms;
            hooks.onSleep();
        },
    };
    const done: Step[] = [];
    const notes: unknown[] = [];
    const devices = {
        phone: (role: 'a' | 'b') => phones[role],
        codes: new Codes(
            () => 0.5,
            () => undefined,
        ),
        undo: { add: async () => undefined, done: async (step: Step) => void done.push(step) },
    } as unknown as Devices;
    const run = {
        page,
        devices,
        clock,
        rehearsal: false,
        openPage: () => undefined,
        newExtensionPage: async () => page,
        note: (data: unknown) => void notes.push(data),
        notJudged: () => undefined,
        usage: new Usage(),
    } as unknown as Run;
    return { steps: new DeviceSteps(run), items, storage, hooks, done, notes };
}

const roles = {
    [TRUST]: {
        identity: { installationId: 'computer' },
        peers: [
            { installationId: 'one', state: 'paired' },
            { installationId: 'two', state: 'paired' },
        ],
    },
    'veles.matrix.roles': { one: 'a', two: 'b' },
};
const fields = (codes: string | null): Fields => ({
    process: 'p',
    bank: 'n',
    local: 'l',
    codes,
});

describe('copyOff', () => {
    it('stores the setting as off without looking at a page that may still load it', async () => {
        const { steps, items } = setup({ [SETTINGS]: ON });
        await (
            await steps.command('copyOff')
        )({ do: 'browser', action: 'copyOff' });
        expect(items[SETTINGS]).toEqual({ version: 1, automaticCopy: false });
    });

    it('fails when the setting cannot be stored, so that the opposite stays open', async () => {
        const { steps, storage } = setup({ [SETTINGS]: ON });
        storage.set.mockRejectedValue(new Error('no storage'));
        const off = await steps.command('copyOff');
        await expect(off({ do: 'browser', action: 'copyOff' })).rejects.toThrow('no storage');
    });
});

describe('dropped', () => {
    it('takes the opposite off the list only when the record lacks the peer', async () => {
        const { steps, items, hooks, done } = setup({ ...roles });
        let sleeps = 0;
        hooks.onSleep = () => {
            expect(done).toEqual([]);
            sleeps += 1;
            if (sleeps === 2) items[TRUST] = { ...roles[TRUST], peers: [roles[TRUST].peers[0]] };
        };
        await steps.dropped('two');
        expect(sleeps).toBe(2);
        expect(done).toEqual([{ do: 'browser', action: 'dropPeer', value: 'two' }]);
    });

    it('keeps the opposite when the peer stays', async () => {
        const { steps, done } = setup({ ...roles });
        await expect(steps.dropped('two')).rejects.toThrow('did not happen');
        expect(done).toEqual([]);
    });
});

describe('expectState', () => {
    const kept = { do: 'phoneState', name: 'before' } as const;
    const expected = { do: 'expectState', name: 'before' } as const;

    it('compares a phone with its own state', async () => {
        const phones = {
            a: { state: async () => fields('of a') },
            b: { state: async () => fields('of b') },
        };
        const { steps } = setup({ ...roles }, phones);
        await (
            await steps.command('phoneState')
        )({ ...kept, phone: 'a' });
        await (
            await steps.command('phoneState')
        )({ ...kept, phone: 'b' });
        await (
            await steps.command('expectState')
        )({ ...expected, phone: 'a', same: ['codes'] });
    });

    it.each(['same', 'other'] as const)(
        'fails "%s" on codes that it cannot read',
        async (field) => {
            const answers = [fields('some'), fields(null)];
            const phones = { a: { state: async () => answers.shift() } };
            const { steps } = setup({ ...roles }, phones);
            await (
                await steps.command('phoneState')
            )({ ...kept, phone: 'a' });
            const check = (await steps.command('expectState'))({
                ...expected,
                phone: 'a',
                [field]: ['codes'],
            });
            await expect(check).rejects.toThrow(`codes is not ${field}`);
        },
    );
});

describe('sample', () => {
    it('fails when the codes before the new one were not read', async () => {
        const held = { at: 1, unlocked: false, events: [{ id: 'old', received: 0, expires: 9 }] };
        let reads = 0;
        const events = async () => {
            reads += 1;
            if (reads === 1) throw new Error('no delivery times');
            return held;
        };
        const phones = { a: { events, post: async () => undefined } };
        const { steps, notes } = setup({ ...roles }, phones);
        await (
            await steps.command('code')
        )({ do: 'code', phone: 'a', name: 'locked', wait: false });
        const sample = (await steps.command('sample'))({
            do: 'sample',
            phone: 'a',
            name: 'locked',
            text: 'one',
        });
        await expect(sample).rejects.toThrow('the codes before "locked" are not known');
        expect(notes).toEqual([{ code: 'locked' }]);
    });
});

describe('command', () => {
    it('has a command for every step of a case', async () => {
        const run = new Run({} as never, { output: '', tap: false, fakeHost: false });
        const own = (run as unknown as { commands: Record<string, unknown> }).commands;
        for (const name of Object.keys(STEPS).filter((step) => !Object.hasOwn(own, step))) {
            expect(typeof (await run.device.command(name)), name).toBe('function');
        }
    });

    it('returns every name of the table from its module', async () => {
        const run = new Run({} as never, { output: '', tap: false, fakeHost: false });
        for (const [name, path] of Object.entries(STEP_MODULES)) {
            expect(typeof (await run.device.command(name)), name).toBe('function');
            expect(run.usage.files()).toContain(path);
        }
    });
});

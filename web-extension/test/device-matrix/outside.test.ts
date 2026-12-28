import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Step } from './case.ts';
import { fileJournal, onSignals, Opposites, placeOf, settle, type Journal } from './outside.ts';

function memory(initial: Step[] = []): Journal & { steps: Step[] } {
    const journal = {
        steps: initial,
        read: async () => [...journal.steps],
        write: async (open: Step[]) => {
            await Promise.resolve();
            journal.steps = [...open];
        },
    };
    return journal;
}

const phoneStep = (action: string, phone: 'a' | 'b' = 'a'): Step => ({
    do: 'phone',
    phone,
    action,
});
const pcStep = (action: string): Step => ({ do: 'computer', action });
const pageStep = (action: string, value?: string): Step => ({
    do: 'browser',
    action,
    ...(value ? { value } : {}),
});

function setup(
    journals = { a: memory(), b: memory(), computer: memory() },
    failing: string[] = [],
) {
    const acted: string[] = [];
    const opposites = new Opposites(journals, async (step) => {
        if (failing.includes(step.action ?? step.do)) throw new Error('no');
        acted.push(step.action ?? step.do);
    });
    return { opposites, journals, acted };
}

describe('Opposites', () => {
    it('writes the journal before add resolves and runs the opposites in reverse', async () => {
        const { opposites, journals, acted } = setup();
        await opposites.add(phoneStep('shareOn'));
        expect(journals.a.steps).toEqual([phoneStep('shareOn')]);
        await opposites.add(pcStep('radioOn'));
        await opposites.add(phoneStep('unlock', 'b'));
        expect(await opposites.restore()).toEqual([]);
        expect(acted).toEqual(['unlock', 'radioOn', 'shareOn']);
        expect([journals.a.steps, journals.b.steps, journals.computer.steps]).toEqual([[], [], []]);
    });

    it('returns what it could not put back and goes on with the rest', async () => {
        const { opposites, journals, acted } = setup(undefined, ['radioOn']);
        await opposites.add(phoneStep('shareOn'));
        await opposites.add(pcStep('radioOn'));
        expect(await opposites.restore()).toEqual(['radioOn']);
        expect(acted).toEqual(['shareOn']);
        expect(journals.computer.steps).toEqual([pcStep('radioOn')]);
    });

    it('does not keep one step twice, and takes it off when it is done', async () => {
        const { opposites, journals, acted } = setup();
        await opposites.add(phoneStep('shareOn'));
        await opposites.add(phoneStep('shareOn'));
        expect(journals.a.steps).toHaveLength(1);
        await opposites.done(phoneStep('shareOn'));
        expect(journals.a.steps).toEqual([]);
        await opposites.restore();
        expect(acted).toEqual([]);
    });

    it('does each step once when restore is called twice', async () => {
        const { opposites, acted } = setup();
        await opposites.add(pcStep('restoreHost'));
        await Promise.all([opposites.restore(), opposites.restore()]);
        await opposites.restore();
        expect(acted).toEqual(['restoreHost']);
    });

    it('keeps a step of the browser with the computer, whatever phone it names', async () => {
        const { opposites, journals } = setup();
        const pair: Step = { do: 'pair', phone: 'b' };
        await opposites.add(pair);
        await opposites.add(pageStep('dropPeer', 'made-up'));
        expect(journals.computer.steps).toHaveLength(2);
        expect(placeOf(pair)).toBe('browser');
        expect(placeOf(pcStep('startBrowser'))).toBe('phones and computer');
        expect(placeOf(phoneStep('stayOn'))).toBe('phones and computer');
    });

    it('does what a killed run left, place by place', async () => {
        const journals = {
            a: memory([phoneStep('shareOn')]),
            b: memory(),
            computer: memory([
                pcStep('startBrowser'),
                pageStep('dropPeer', 'x'),
                pcStep('restoreHost'),
            ]),
        };
        const { opposites, acted } = setup(journals);
        const first = await opposites.recover('phones and computer');
        expect(first).toEqual({
            done: ['shareOn on phone a', 'restoreHost', 'startBrowser'],
            left: [],
        });
        expect(journals.computer.steps).toEqual([pageStep('dropPeer', 'x')]);
        await opposites.recover('browser');
        expect(acted).toEqual(['shareOn', 'restoreHost', 'startBrowser', 'dropPeer']);
    });

    it('does a phone step that a run with the other computer left', async () => {
        const phones = { a: memory(), b: memory() };
        const windows = setup({ ...phones, computer: memory() });
        await windows.opposites.add(phoneStep('unlock'));
        const mac = setup({ ...phones, computer: memory() });
        expect((await mac.opposites.recover('phones and computer')).done).toEqual([
            'unlock on phone a',
        ]);
    });

    it('names what recover could not do', async () => {
        const journals = { a: memory(), b: memory(), computer: memory([pcStep('radioOn')]) };
        const { opposites } = setup(journals, ['radioOn']);
        expect(await opposites.recover('phones and computer')).toEqual({
            done: [],
            left: ['radioOn'],
        });
    });
});

describe('fileJournal', () => {
    it('keeps the open steps in a file of the device', async () => {
        const state = mkdtempSync(join(tmpdir(), 'journal-'));
        const journal = fileJournal({ XDG_STATE_HOME: state }, '/unused', 'veles-device-abc');
        expect(await journal.read()).toEqual([]);
        await journal.write([phoneStep('shareOn')]);
        expect(await journal.read()).toEqual([phoneStep('shareOn')]);
        const folder = join(state, 'veles-device-matrix', 'open');
        expect(readdirSync(folder)).toEqual(['veles-device-abc.json']);
        expect(readFileSync(join(folder, 'veles-device-abc.json'), 'utf8')).not.toContain('serial');
    });
});

describe('onSignals', () => {
    it('ends once for both signals and can be taken off', () => {
        const handlers = new Map<string, () => void>();
        let ended = 0;
        const off = onSignals(
            {
                once: (name: string, handler: () => void) => void handlers.set(name, handler),
                off: (name: string) => void handlers.delete(name),
            } as unknown as NodeJS.Process,
            async () => void (ended += 1),
        );
        handlers.get('SIGINT')?.();
        handlers.get('SIGTERM')?.();
        expect(ended).toBe(1);
        off();
        expect(handlers.size).toBe(0);
    });
});

describe('settle', () => {
    it('names the phone whose posting of codes failed', async () => {
        const phones = {
            a: { settled: () => Promise.resolve() },
            b: { settled: () => Promise.reject(new Error('no post')) },
        };
        expect(await settle(phones)).toEqual(['the codes of phone b: no post']);
    });
});

describe('restore with a step to keep', () => {
    it('leaves it open and puts the others back', async () => {
        const { opposites, acted } = setup();
        const stayOn: Step = { do: 'phone', phone: 'a', action: 'stayOn', value: '0' };
        const keep = (step: Step) => step.action === 'stayOn';
        await opposites.add(stayOn);
        await opposites.add({ do: 'computer', action: 'radioOn' });
        expect(opposites.open(keep)).toEqual([{ do: 'computer', action: 'radioOn' }]);
        await opposites.restore(keep);
        expect(acted).toEqual(['radioOn']);
        expect(opposites.open()).toEqual([stayOn]);
    });
});

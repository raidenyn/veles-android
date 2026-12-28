import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { fileStore, identity, mayRun, type IdentityParts } from './rehearsal.ts';

const PARTS: IdentityParts = {
    caseText: '{"steps":[]}',
    platform: 'windows',
    tap: true,
    tool: { 'run.ts': '1' },
    config: '{}',
    phones: { a: '1 then', b: '1 then' },
    browser: '1',
    extension: { 'manifest.json': '2' },
    host: '3',
};

describe('identity', () => {
    const changed: Partial<IdentityParts>[] = [
        { caseText: 'other' },
        { platform: 'macos' },
        { tap: false },
        { tool: { 'run.ts': '2' } },
        { config: 'other' },
        { phones: { a: '2', b: '1 then' } },
        { browser: '2' },
        { extension: { 'manifest.json': '3' } },
        { host: '4' },
    ];

    it.each(changed)('changes with %o', (change) => {
        expect(identity({ ...PARTS, ...change })).not.toBe(identity(PARTS));
    });

    it('does not change with the order of keys', () => {
        const turned = { ...PARTS, phones: { b: '1 then', a: '1 then' } };
        expect(identity(turned)).toBe(identity(PARTS));
    });
});

describe('mayRun', () => {
    const run = {
        fakeHost: false,
        realDevices: true,
        known: false,
        command: 'npm run device-matrix -- c.json out',
    };

    it('refuses a long run without a passed rehearsal and gives the command', () => {
        const refusal = mayRun({ ...run, seconds: 60 });
        expect(refusal).toContain(run.command);
        expect(refusal?.endsWith(' --rehearse')).toBe(true);
        expect(mayRun({ ...run, seconds: Infinity })).not.toBeNull();
    });

    it('allows a short, a rehearsed and a fake-host run', () => {
        expect(mayRun({ ...run, seconds: 59 })).toBeNull();
        expect(mayRun({ ...run, seconds: 600, known: true })).toBeNull();
        const fake = { ...run, seconds: 600, fakeHost: true, realDevices: false };
        expect(mayRun(fake)).toBeNull();
    });
});

describe('mayRun with real devices', () => {
    it('does not let the fake host take the place of a rehearsal', () => {
        const run = { seconds: 600, known: false, command: 'c' };
        expect(mayRun({ ...run, fakeHost: true, realDevices: true })).not.toBeNull();
    });
});

describe('fileStore', () => {
    it('finds what it stored', async () => {
        const state = mkdtempSync(join(tmpdir(), 'rehearsal-'));
        const store = fileStore({ XDG_STATE_HOME: state }, '/unused');
        expect(await store.has('abc')).toBe(false);
        await store.add('abc', { steps: 1 });
        expect(await store.has('abc')).toBe(true);
        expect(await fileStore({}, state).has('abc')).toBe(false);
    });
});

import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Run } from './steps.ts';
import { settleJudgement, sources, storeRehearsal, storeRun, withoutSecrets } from './store.ts';

const run = {
    completed: true,
    portCount: 0,
    entries: [],
    secrets: new Set<string>(),
    durations: [{ step: 1, do: 'open', seconds: 0 }],
    unjudged: [1],
} as unknown as Run;

const folder = () => mkdtempSync(join(tmpdir(), 'store-'));
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
const outcome = { tap: true, test: { steps: [], noPort: true }, seconds: 2, problems: [] };

describe('storeRun', () => {
    it('is not clean when something was not put back, and names it', async () => {
        const output = folder();
        const clean = await storeRun(run, { ...outcome, output, notRestored: ['radioOn'] });
        expect(clean).toBe(false);
        expect(read(join(output, 'judgement.json'))).toMatchObject({
            clean: false,
            notRestored: ['radioOn'],
            seconds: 2,
        });
    });

    it('is clean when everything was put back', async () => {
        expect(await storeRun(run, { ...outcome, output: folder(), notRestored: [] })).toBe(true);
    });
});

describe('a case that handed its page on', () => {
    const judged = (output: string) => read(join(output, 'judgement.json'));
    const handed = async () => {
        const output = folder();
        const given = { ...outcome, output, notRestored: [], handed: true };
        expect(await storeRun(run, given)).toBe(true);
        return output;
    };

    it('is not clean while its ending has not run', async () => {
        expect(judged(await handed())).toMatchObject({ clean: false, ending: { in: null } });
    });

    it.each([true, false])('takes the verdict of the ending: %s', async (clean) => {
        const output = await handed();
        await settleJudgement(output, true, { in: 'last', clean });
        expect(judged(output)).toMatchObject({ clean, ending: { in: 'last', clean } });
    });
});

describe('storeRehearsal', () => {
    it('writes a record that is no evidence, and nothing that could pass for it', async () => {
        const output = folder();
        await storeRehearsal(run, output, true, []);
        expect(read(join(output, 'rehearsal.json'))).toMatchObject({
            evidence: false,
            passed: true,
            notJudged: [1],
        });
        expect(readdirSync(output).sort()).toEqual(['rehearsal-log.jsonl', 'rehearsal.json']);
    });
});

describe('sources', () => {
    it('covers every file of the tool, without tests', async () => {
        const names = Object.keys(await sources(import.meta.dirname));
        expect(names).toContain('remote/windows/host.ps1');
        expect(names).toContain('run.ts');
        expect(names.some((name) => name.endsWith('.test.ts'))).toBe(false);
    });
});

describe('withoutSecrets', () => {
    it('hides every secret in what is printed', () => {
        const message = 'goto chrome-extension://madeupid/x: fill("made up code")';
        const shown = withoutSecrets(message, ['madeupid', 'made up code', '']);
        expect(shown).toBe('goto chrome-extension://[redacted]/x: fill("[redacted]")');
    });
});

describe('withoutSecrets and ids', () => {
    it('hides a long id that no list names, and the longer secret first', () => {
        const id = 'a1'.repeat(16);
        expect(withoutSecrets(`handle="${id}" abcdef`, ['abc', 'abcdef'])).toBe(
            'handle="[redacted]" [redacted]',
        );
    });
});

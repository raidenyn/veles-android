import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { COMPUTER_ACTIONS, PHONE_ACTIONS, STEPS, type Case, type Step } from './case.ts';
import type { Config } from './config.ts';
import { Loader, Usage, type ModulePath } from './load.ts';
import { closure, uncounted, usedConfig, usedFiles, usesOf } from './uses.ts';

const HERE = import.meta.dirname;
const read = (file: string): string => readFileSync(join(HERE, file), 'utf8');
const edited =
    (name: string) =>
    (file: string): string =>
        file === name ? `${read(file)}\n// edited` : read(file);
const stopApp = JSON.parse(read('cases/stop-app.json')) as Case;

const SAME = [
    'README.md',
    'coverage.json',
    'steps/state.ts',
    'phone-actions/lock.ts',
    'remote/macos/host.sh',
    'remote/windows/radio.ps1',
    'cases/copy.json',
];
const OTHER = [
    'steps.ts',
    'waits.ts',
    'device-steps.ts',
    'steps/codes.ts',
    'phone-actions/app.ts',
    'remote/windows/host.ps1',
    'remote/windows/common.ps1',
    'fake-host.ts',
];

describe('the files that a case uses', () => {
    const before = usedFiles(stopApp, 'windows', read);

    it.each(SAME)('keeps the files of stop-app after an edit of %s', (name) => {
        expect(usedFiles(stopApp, 'windows', edited(name))).toEqual(before);
    });

    it.each(OTHER)('changes them after an edit of %s', (name) => {
        expect(usedFiles(stopApp, 'windows', edited(name))).not.toEqual(before);
    });

    it('leaves out an import that is only a type', () => {
        const files: Record<string, string> = {
            'a.ts': "import type { B } from './b.ts';\nimport {\n    c,\n} from './sub/c.ts';\n",
            'sub/c.ts': "export { d } from '../d.ts';\nexport type { E } from './e.ts';\n",
            'd.ts': '',
        };
        expect(closure('a.ts', (file) => files[file])).toEqual(['a.ts', 'd.ts', 'sub/c.ts']);
    });

    it('counts the script of an opposite', () => {
        const test: Case = { steps: [{ do: 'computer', action: 'holdService', value: 'a' }] };
        expect(usesOf(test, 'windows').scripts).toContain('remote/windows/hold.ps1');
        const closed: Case = { steps: [{ do: 'computer', action: 'closeBrowser' }] };
        expect(usesOf(closed, 'macos').scripts).toContain('remote/macos/browser.sh');
    });

    it('counts the browser script for a clipboard step alone', () => {
        const test: Case = { steps: [{ do: 'clipboard' }] };
        expect(usesOf(test, 'windows').scripts).toContain('remote/windows/browser.ps1');
    });

    it('counts the modules of an opposite and of a click that needs one', () => {
        const steps: Step[] = [
            { do: 'phone', phone: 'a', action: 'killProcess' },
            { do: 'click', action: 'set_automatic_copy' },
            { do: 'click', action: 'ask_remove', row: 'a' },
        ];
        expect(usesOf({ steps }, 'windows').modules).toEqual([
            'phone-actions/app.ts',
            'steps/codes.ts',
            'steps/peers.ts',
        ]);
    });

    it('covers every step and action of a case', () => {
        for (const name of Object.keys(STEPS)) {
            expect(() => usesOf({ steps: [{ do: name }] }, 'windows'), name).not.toThrow();
        }
        for (const action of Object.keys(PHONE_ACTIONS)) {
            const step: Step = { do: 'phone', phone: 'a', action };
            expect(usesOf({ steps: [step] }, 'windows').modules, action).not.toEqual([]);
        }
        for (const [action, { platforms }] of Object.entries(COMPUTER_ACTIONS)) {
            for (const platform of platforms) {
                const step: Step = { do: 'computer', action };
                const { scripts } = usesOf({ steps: [step] }, platform);
                expect(scripts.length, `${action} on ${platform}`).toBeGreaterThan(0);
                for (const script of scripts) expect(() => read(script), script).not.toThrow();
            }
        }
    });

    it('finds import() in load.ts only', () => {
        const files = readdirSync(HERE, { recursive: true, encoding: 'utf8' }).filter(
            (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
        );
        const dynamic = files.filter((file) => /(?<![.\w])import\(/.test(read(file)));
        expect(dynamic).toEqual(['load.ts']);
    });
});

describe('what a case ran', () => {
    it('names a file that ran and was not counted', () => {
        expect(uncounted({ 'steps.ts': 'x' }, ['steps.ts', 'steps/peers.ts'])).toEqual([
            'steps/peers.ts',
        ]);
    });

    it('notes a module again for the next case and forgets the earlier one', async () => {
        const usage = new Usage();
        const loader = new Loader(usage);
        const path: ModulePath = 'steps/state.ts';
        await loader.module(path);
        usage.note('remote/windows/radio.ps1');
        usage.begin();
        expect(usage.files()).toEqual([]);
        await loader.module(path);
        expect(usage.files()).toEqual([path]);
    });
});

describe('the settings of a run', () => {
    const config = {
        app: 'the.app',
        phones: { a: { serial: 'one' }, b: { serial: 'two' } },
        computers: { windows: { folder: 'w' }, macos: { folder: 'm' } },
    } as unknown as Config;
    const changed = (part: object) => usedConfig({ ...config, ...part } as Config, 'windows');

    it('keeps the settings of the other computer out', () => {
        const computers = { ...config.computers, macos: { folder: 'elsewhere' } };
        expect(changed({ computers })).toBe(usedConfig(config, 'windows'));
    });

    it.each([
        ['a phone', { phones: { a: { serial: 'other' }, b: { serial: 'two' } } }],
        ['the app', { app: 'another.app' }],
        ['the computer', { computers: { windows: { folder: 'x' } } }],
    ])('changes with %s', (_, part) => {
        expect(changed(part)).not.toBe(usedConfig(config, 'windows'));
    });
});

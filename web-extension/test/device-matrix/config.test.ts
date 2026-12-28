import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

import { afterAll, describe, expect, it } from 'vitest';

import { configPath, configSecrets, parseConfig, refuseInside, workTreesOf } from './config.ts';

const example = readFileSync(join(import.meta.dirname, 'config.example.json'), 'utf8');
const edited = (change: (config: ReturnType<typeof JSON.parse>) => void): string => {
    const config = JSON.parse(example);
    change(config);
    return JSON.stringify(config);
};

const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'veles-config-')));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

describe('parseConfig', () => {
    it('accepts the example', () => {
        expect(parseConfig(example).app).toBe('me.nagaev.veles.otp23');
    });

    it('names all missing fields together', () => {
        const text = edited((config) => {
            delete config.app;
            delete config.phones.b;
            delete config.computers.windows.browser;
        });
        expect(() => parseConfig(text)).toThrow(/app.*phones\.b.*windows\.browser/s);
    });

    it('refuses an unknown field, a Mac without gui and a far debugging port', () => {
        const unknown = edited((config) => (config.computers.windows.shel = []));
        expect(() => parseConfig(unknown)).toThrow(/unknown.*shel/);
        const gui = edited((config) => delete config.computers.macos.gui);
        expect(() => parseConfig(gui)).toThrow(/macos\.gui/);
        const far = edited((config) => (config.computers.windows.cdp = 'http://192.0.2.1:9333'));
        expect(() => parseConfig(far)).toThrow(/loopback/);
    });

    it('refuses two computers with one debugging address', () => {
        const same = edited((config) => (config.computers.macos.cdp = 'http://localhost:9333/'));
        expect(() => parseConfig(same)).toThrow(/same address/);
    });

    it('asks only the chosen computer for its extension id', () => {
        const text = edited((config) => delete config.computers.macos.extensionId);
        expect(parseConfig(text, { setup: false, platform: 'windows' })).toBeDefined();
        expect(() => parseConfig(text, { setup: false, platform: 'macos' })).toThrow(/macos/);
    });

    it('lets only the setup miss the extension id', () => {
        const text = edited((config) => delete config.computers.windows.extensionId);
        expect(() => parseConfig(text)).toThrow(/extensionId/);
        expect(parseConfig(text, { setup: true }).computers.windows).toBeDefined();
    });
});

describe('the place of the file', () => {
    it('is VELES_DEVICES or the file in .config', () => {
        expect(configPath({ VELES_DEVICES: '/x/y.json' }, '/h')).toBe('/x/y.json');
        expect(configPath({}, '/h')).toBe('/h/.config/veles-devices.json');
    });

    it('may not be inside a work tree, also through a link', () => {
        const tree = join(temporary, 'tree');
        mkdirSync(tree);
        writeFileSync(join(tree, 'c.json'), '{}');
        symlinkSync(join(tree, 'c.json'), join(temporary, 'link.json'));
        for (const path of [join(tree, 'c.json'), join(temporary, 'link.json')]) {
            expect(() => refuseInside(path, [tree])).toThrow(/inside a work tree/);
        }
        writeFileSync(join(temporary, 'outside.json'), '{}');
        expect(() => refuseInside(join(temporary, 'outside.json'), [tree])).not.toThrow();
    });
});

describe('configSecrets', () => {
    it('holds serials, ids, folders, paths and the hosts of the commands', () => {
        const config = parseConfig(
            edited((c) => {
                c.phones.a.serial = 'abc123-serial';
                c.computers.windows.extensionId = 'extensionidvalue';
                c.computers.windows.shell = ['ssh', 'somebody@some-host', '-q'];
            }),
        );
        const secrets = configSecrets(config);
        expect(secrets).toContain('abc123-serial');
        expect(secrets).toContain('extensionidvalue');
        expect(secrets).toContain('somebody@some-host');
        expect(secrets).toContain('veles-devices');
        expect(secrets).not.toContain('ssh');
    });
});

describe('workTreesOf', () => {
    it('skips a registered work tree whose folder is gone', () => {
        const here = realpathSync(tmpdir());
        const list = `worktree ${here}\nHEAD 0\n\nworktree ${here}/no-such-folder\nprunable\n`;
        expect(workTreesOf(list)).toEqual([here]);
    });
});

describe('parseConfig of a broken file', () => {
    it('names the fault without quoting the file', () => {
        const broken = '{ "serial": MADEUP }';
        expect(() => parseConfig(broken)).toThrow(/^the configuration file is not valid JSON$/);
    });
});

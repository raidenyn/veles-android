import { describe, expect, it } from 'vitest';

import type { Platform, Step } from './case.ts';
import { computer, parseObserver, start, withArguments, type Start } from './computer.ts';
import type { Computer } from './config.ts';
import type { Exec } from './exec.ts';
import type { Clock } from './waits.ts';

const CONFIG: Computer = {
    shell: ['remote', 'shell'],
    copy: ['remote', 'copy', '{from}', '{to}'],
    folder: 'veles-devices',
    browser: '/made/up/browser',
    gui: 'in-session',
    tunnel: [],
    cdp: 'http://127.0.0.1:9333',
    extensionId: 'made-up-id',
};

/** The script that an input carries: PowerShell goes as one encoded line. */
function sent(input: string): string {
    const encoded = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(input);
    return encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : input;
}

function ticking(): Clock {
    let now = 0;
    return { now: () => now, sleep: async (ms) => void (now += ms) };
}

interface Setup {
    answers: Record<string, string>;
    scripts: string[];
    calls: string[][];
    log: string[];
    observer: string[];
    failing?: string;
    /** The observer ends on its own. */
    dies?: boolean;
}

function setup(platform: Platform) {
    const state: Setup = { answers: {}, scripts: [], calls: [], log: [], observer: [] };
    const exec: Exec = async (argv, options) => {
        const script = sent(options?.input ?? '');
        state.calls.push(argv);
        state.scripts.push(script);
        state.log.push('shell');
        if (state.failing && script.includes(state.failing))
            throw new Error('remote exited with 1');
        const key = Object.keys(state.answers).find((part) => script.includes(part));
        return key ? state.answers[key] : '';
    };
    let release: () => void = () => undefined;
    const stopped = new Promise<void>((done) => (release = done));
    const start: Start = (argv, input) => {
        state.calls.push(argv);
        state.scripts.push(sent(input));
        async function* lines() {
            yield 'observer ready';
            yield* state.observer.slice(0, 1);
            if (state.dies) return;
            await stopped;
            yield* state.observer.slice(1);
        }
        return { lines: lines(), end: () => undefined };
    };
    const added: Step[] = [];
    const finished: Step[] = [];
    const made = computer({
        platform,
        config: CONFIG,
        exec: async (argv, options) => {
            const output = await exec(argv, options);
            if (sent(options?.input ?? '').includes('observe.stop')) release();
            return output;
        },
        start,
        clock: ticking(),
        undo: {
            add: async (step) => {
                added.push(step);
                state.log.push(`undo ${step.action}`);
            },
            done: async (step) => void finished.push(step),
        },
    });
    return { state, added, finished, computer: made };
}

const step = (action: string): Step => ({ do: 'computer', action });

describe('withArguments', () => {
    it('writes assignments in the language of the computer', () => {
        expect(withArguments('windows', 'body', { Folder: "a'b" })).toBe("$Folder = 'a''b'\nbody");
        expect(withArguments('macos', 'body', { Folder: "a'b" })).toBe("FOLDER='a'\\''b'\nbody");
    });

    it('refuses a line break', () => {
        expect(() => withArguments('macos', '', { Value: 'a\nb' })).toThrow('line break');
    });
});

const ACTIONS: [string, string, string][] = [
    ['killHost', 'host.ps1', 'host.sh'],
    ['closeBrowser', 'browser.ps1', 'browser.sh'],
    ['startBrowser', 'browser.ps1', 'browser.sh'],
    ['removeHost', 'host.ps1', 'host.sh'],
    ['replaceHost', 'host.ps1', 'host.sh'],
    ['restoreHost', 'host.ps1', 'host.sh'],
    ['clickToolbar', 'toolbar.ps1', 'toolbar.applescript'],
    ['clearClipboard', 'browser.ps1', 'browser.sh'],
    ['restoreClipboard', 'browser.ps1', 'browser.sh'],
    ['hosts', 'host.ps1', 'host.sh'],
];

describe('actions', () => {
    for (const platform of ['windows', 'macos'] as const) {
        it.each(ACTIONS)(
            `%s on ${platform} sends its script to the shell`,
            async (action, win, mac) => {
                const { computer: pc, state } = setup(platform);
                state.answers['result '] = '';
                await pc.run(action);
                expect(state.calls.at(-1)).toEqual(CONFIG.shell);
                const marker = `# veles: ${platform === 'windows' ? win : mac}`;
                expect(state.scripts.some((script) => script.includes(marker))).toBe(true);
            },
        );
    }

    it.each([
        ['closeBrowser', 'startBrowser'],
        ['removeHost', 'restoreHost'],
        ['replaceHost', 'restoreHost'],
        ['holdService', 'releaseService'],
        ['clearClipboard', 'restoreClipboard'],
    ])('%s keeps %s before it acts', async (action, opposite) => {
        const { computer: pc, state, added, finished } = setup('windows');
        await pc.run(action, 'winrt:000000000000:0');
        expect(added).toEqual([step(opposite)]);
        expect(state.log[0]).toBe(`undo ${opposite}`);
        await pc.run(opposite);
        expect(finished).toEqual([step(opposite)]);
    });

    it('leaves the opposite on the list when the shell fails', async () => {
        const { computer: pc, state, added, finished } = setup('macos');
        state.failing = 'ACTION=';
        await expect(pc.run('removeHost')).rejects.toThrow(
            '"removeHost" failed on the computer: remote exited with 1',
        );
        expect(added).toEqual([step('restoreHost')]);
        expect(finished).toEqual([]);
    });

    it('refuses to hold the service on macOS', async () => {
        const { computer: pc, added } = setup('macos');
        await expect(pc.run('holdService', 'x')).rejects.toThrow('does not exist on macos');
        expect(added).toEqual([]);
    });

    it('waits until the radio says off', async () => {
        const { computer: pc, state, added } = setup('windows');
        state.answers["$Action = 'read'"] = 'result off';
        await pc.run('radioOff');
        expect(added).toEqual([step('radioOn')]);
        expect(state.log[0]).toBe('undo radioOn');
    });

    it('fails when the radio stays on', async () => {
        const { computer: pc, state } = setup('windows');
        state.answers["$Action = 'read'"] = 'result on';
        await expect(pc.run('radioOff')).rejects.toThrow(
            'the Bluetooth of the computer did not switch off',
        );
    });

    it('counts the hosts', async () => {
        const { computer: pc, state } = setup('macos');
        state.answers["ACTION='hosts'"] = 'result 2\n';
        expect(await pc.run('hosts')).toBe(2);
    });

    it('compares the clipboard on the computer', async () => {
        const { computer: pc, state } = setup('windows');
        state.answers['$Action = '] = 'result same\n';
        expect(await pc.clipboardHolds('123456')).toBe(true);
        state.answers['$Action = '] = 'result different\n';
        expect(await pc.clipboardHolds('123456')).toBe(false);
    });

    it('reads the clock and the hash of the host', async () => {
        const { computer: pc, state } = setup('macos');
        state.answers["ACTION='clock'"] = 'result 1700\n';
        state.answers["ACTION='hash'"] = 'result abc\n';
        expect(await pc.clock()).toBe(1700);
        expect(await pc.hostHash()).toBe('abc');
    });
});

describe('observer', () => {
    it('parses what both observers write', () => {
        const text = [
            'observer ready',
            'seen at=10 pid=1',
            'seen at=11 pid=2',
            'exit at=20 pid=1 code=0',
            'still running pid=2',
            'observer done',
        ].join('\n');
        expect(parseObserver(text)).toEqual([
            { pid: 1, seen: 10, exit: 20, code: 0 },
            { pid: 2, seen: 11, exit: null, code: null },
        ]);
        expect(parseObserver('seen at=1 pid=3\nexit at=2 pid=3')).toEqual([
            { pid: 3, seen: 1, exit: 2, code: null },
        ]);
    });

    it.each(['windows', 'macos'] as const)(
        'on %s reads until the stop file ends it',
        async (platform) => {
            const { computer: pc, state } = setup(platform);
            state.observer = ['seen at=10 pid=1', 'exit at=20 pid=1 code=0', 'observer done'];
            await pc.run('observe');
            expect(pc.hostExits().filter((host) => host.exit !== null)).toEqual([]);
            expect(await pc.endObserver()).toEqual([{ pid: 1, seen: 10, exit: 20, code: 0 }]);
            expect(state.scripts.at(-1)).toContain('observe.stop');
        },
    );
});

describe('an observer that ended early', () => {
    it('is reported once, so that the next case is not blamed for it', async () => {
        const { computer: pc, state } = setup('windows');
        state.dies = true;
        await pc.run('observe');
        await expect(pc.endObserver()).rejects.toThrow('ended before it was asked to');
        expect(await pc.endObserver()).toEqual([]);
    });
});

describe('parseObserver of a host that cannot be watched', () => {
    it('keeps it as a host without an exit, so that a timed run is not clean', () => {
        expect(parseObserver('no handle pid=7')).toEqual([
            { pid: 7, seen: 0, exit: null, code: null },
        ]);
    });
});

describe('start', () => {
    it('keeps the program out of the reach of Ctrl+C in the terminal', async () => {
        const own = '/proc/self/stat';
        const running = start(['cat', own], '');
        let line = '';
        for await (const next of running.lines) line = next;
        const [, , , , group] = line.split(' ');
        const mine = (await import('node:fs')).readFileSync(own, 'utf8').split(' ')[4];
        expect(group).not.toBe(mine);
    });
});

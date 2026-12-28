// The outside actions on one computer: each sends a script of `remote/` to its shell.

import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import type { Platform, Step } from './case.ts';
import type { Computer } from './config.ts';
import type { Exec } from './exec.ts';
import type { Usage } from './load.ts';
import type { Undo } from './phone.ts';
import { waitFor, type Clock } from './waits.ts';

export interface HostExit {
    pid: number;
    seen: number;
    exit: number | null;
    code: number | null;
}

export type Start = (
    argv: string[],
    input: string,
) => { lines: AsyncIterable<string>; end(): void };

const started = new Set<() => void>();

/** Ends every program still running: they are out of the reach of Ctrl+C. */
export function endStarted(): void {
    for (const end of started) end();
}

export const start: Start = ([program, ...args], input) => {
    // Its own process group: Ctrl+C in the terminal must not end a tunnel that the restore needs.
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    // A connection that fails ends the lines; it must not end the run before the devices are put back.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
    const end = () => void child.kill();
    started.add(end);
    child.on('close', () => started.delete(end));
    return { lines: createInterface({ input: child.stdout }), end };
};

/** How long an asked observer may take to end. */
const OBSERVER_LIMIT = 30_000;

export function parseObserver(text: string): HostExit[] {
    const hosts = new Map<number, HostExit>();
    for (const line of text.split('\n')) {
        const unwatched = /^no handle pid=(\d+)/.exec(line.trim());
        if (unwatched) {
            const pid = Number(unwatched[1]);
            hosts.set(pid, { pid, seen: 0, exit: null, code: null });
        }
        const found = /^(seen|exit) at=(\d+) pid=(\d+)(?: code=(\d+))?/.exec(line.trim());
        if (!found) continue;
        const [, kind, at, pid, code] = found;
        const host = hosts.get(Number(pid));
        if (kind === 'seen') {
            hosts.set(Number(pid), { pid: Number(pid), seen: Number(at), exit: null, code: null });
        } else if (host) {
            host.exit = Number(at);
            host.code = code === undefined ? null : Number(code);
        }
    }
    return [...hosts.values()];
}

/** Puts assignments before a script; a value cannot leave its quotes. */
export function withArguments(
    platform: Platform,
    script: string,
    values: Record<string, string>,
): string {
    const lines = Object.entries(values).map(([name, value]) => {
        if (/[\r\n]/.test(value)) throw new Error(`a line break in the value of ${name}`);
        return platform === 'windows'
            ? `$${name} = '${value.replaceAll("'", "''")}'`
            : `${name.toUpperCase()}='${value.replaceAll("'", "'\\''")}'`;
    });
    return [...lines, script].join('\n');
}

const remote = (platform: Platform, file: string): string =>
    readFileSync(new URL(`./remote/${platform}/${file}`, import.meta.url), 'utf8');

const MAC_HEAD = [
    'set -euo pipefail',
    'case "$FOLDER" in /*) ROOT="$FOLDER" ;; *) ROOT="$HOME/$FOLDER" ;; esac',
    'gui() { eval "$GUI \\"\\$@\\""; }',
].join('\n');

const heredoc = (content: string): string => `<<'VELES_EOF'\n${content}\nVELES_EOF`;

/** What runs a file on macOS: a shell script as it is, the others through their program. */
function macBody(file: string): string {
    const content = remote('macos', file);
    if (file.endsWith('.sh')) return content;
    if (file.endsWith('.py')) return `python3 -u - "$ROOT" ${heredoc(content)}`;
    const argument = file === 'toolbar.applescript' ? '"$ROOT" "$VALUE"' : '"$ACTION"';
    return [
        `cat > "$ROOT/${file}" ${heredoc(content)}`,
        `gui /usr/bin/osascript "$ROOT/${file}" ${argument}`,
    ].join('\n');
}

/** PowerShell reads its input line by line, so the whole script goes as one line. */
function windowsInput(script: string): string {
    const encoded = Buffer.from(script, 'utf8').toString('base64');
    return (
        "$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; " +
        'try { . ([scriptblock]::Create([Text.Encoding]::UTF8.GetString(' +
        `[Convert]::FromBase64String('${encoded}')))) } catch { $_.Exception.Message; exit 1 }\n\n`
    );
}

/** The text that the computer's shell reads: a file of `remote/` with its arguments. */
export function remoteInput(
    platform: Platform,
    config: Computer,
    call: { file: string; action: string; value: string },
): string {
    const values = {
        Action: call.action,
        Folder: config.folder,
        Browser: config.browser,
        Value: call.value,
        ...(platform === 'macos' ? { Gui: config.gui ?? '' } : {}),
    };
    if (platform === 'windows') {
        const script = `${remote('windows', 'common.ps1')}\n${remote('windows', call.file)}`;
        return windowsInput(withArguments(platform, script, values));
    }
    return withArguments(platform, `${MAC_HEAD}\n${macBody(call.file)}\n`, values);
}

/** An action: the script of each platform, what it is told to do, and its opposite. */
interface Action {
    files: Partial<Record<Platform, string>>;
    does: string;
    opposite?: string;
    restores?: string;
}

const both = (name: string, mac = `${name}.sh`) => ({ windows: `${name}.ps1`, macos: mac });
const HOST = both('host');
const BROWSER = both('browser');
const RADIO = both('radio', 'radio.applescript');
const HOLD = { windows: 'hold.ps1' };

const ACTIONS: Record<string, Action> = {
    killHost: { files: HOST, does: 'kill' },
    hosts: { files: HOST, does: 'hosts' },
    replacedHosts: { files: HOST, does: 'replacedHosts' },
    removeHost: { files: HOST, does: 'remove', opposite: 'restoreHost' },
    replaceHost: { files: HOST, does: 'replace', opposite: 'restoreHost' },
    restoreHost: { files: HOST, does: 'restore', restores: 'restoreHost' },
    closeBrowser: { files: BROWSER, does: 'close', opposite: 'startBrowser' },
    startBrowser: { files: BROWSER, does: 'start', restores: 'startBrowser' },
    clearClipboard: { files: BROWSER, does: 'save', opposite: 'restoreClipboard' },
    restoreClipboard: { files: BROWSER, does: 'restore', restores: 'restoreClipboard' },
    radioOff: { files: RADIO, does: 'off', opposite: 'radioOn' },
    radioOn: { files: RADIO, does: 'on', restores: 'radioOn' },
    clickToolbar: { files: both('toolbar', 'toolbar.applescript'), does: 'click' },
    holdService: { files: HOLD, does: 'hold', opposite: 'releaseService' },
    releaseService: { files: HOLD, does: 'release', restores: 'releaseService' },
};

/** The host script tells the time and hashes the host; on Windows one file goes before each. */
export const ALWAYS: Record<Platform, string[]> = {
    windows: ['remote/windows/common.ps1', `remote/windows/${HOST.windows}`],
    macos: [`remote/macos/${HOST.macos}`],
};

/** The scripts that observe the hosts and stop the observer. */
export const OBSERVER: Record<Platform, string[]> = {
    windows: ['remote/windows/observe.ps1', 'remote/windows/stop.ps1'],
    macos: ['remote/macos/observe.py', 'remote/macos/stop.sh'],
};

/** The files that an action and its opposite send. */
export function scriptsOf(action: string, platform: Platform): string[] {
    if (action === 'observe') return OBSERVER[platform];
    const found = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
    const names = [found, found?.opposite ? ACTIONS[found.opposite] : undefined];
    return names.flatMap((one) => {
        const file = one?.files[platform];
        return file ? [`remote/${platform}/${file}`] : [];
    });
}

export interface ComputerControl {
    run(action: string, value?: string): Promise<unknown>;
    clock(): Promise<number>;
    hostHash(): Promise<string>;
    clipboardHolds(text: string): Promise<boolean>;
    /** The hosts that the observer has reported so far. */
    hostExits(): HostExit[];
    /** Writes the stop file, then reads to the end. */
    endObserver(): Promise<HostExit[]>;
}

interface Options {
    platform: Platform;
    config: Computer;
    exec: Exec;
    start: Start;
    clock: Clock;
    undo: Undo;
    /** Where each file that is sent is noted. */
    usage?: Usage;
}

interface Observer {
    lines: string[];
    ready: boolean;
    ended: boolean;
    done: Promise<void>;
    end(): void;
}

class ShellComputer implements ComputerControl {
    private readonly options: Options;
    private observer: Observer | null = null;

    constructor(options: Options) {
        this.options = options;
    }

    private input(file: string, action: string, value: string): string {
        const { platform, config, usage } = this.options;
        const common = platform === 'windows' ? ['common.ps1'] : [];
        for (const name of [...common, file]) usage?.note(`remote/${platform}/${name}`);
        return remoteInput(platform, config, { file, action, value });
    }

    private async send(file: string, action: string, value = ''): Promise<string> {
        const input = this.input(file, action, value);
        const output = await this.options.exec(this.options.config.shell, {
            input,
            timeout: 120_000,
        });
        return /^result (.*)$/m.exec(output)?.[1].trim() ?? '';
    }

    private step(action: string): Step {
        return { do: 'computer', action };
    }

    private fileOf(name: string): { action: Action; file: string } {
        const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined;
        if (!action) throw new Error(`unknown action "${name}"`);
        const file = action.files[this.options.platform];
        if (!file) throw new Error(`"${name}" does not exist on ${this.options.platform}`);
        return { action, file };
    }

    private async radioState(wanted: string): Promise<void> {
        const file = ACTIONS.radioOff.files[this.options.platform] ?? '';
        try {
            await waitFor(async () => ((await this.send(file, 'read')) === wanted ? true : null), {
                what: 'radio',
                clock: this.options.clock,
            });
        } catch {
            throw new Error(`the Bluetooth of the computer did not switch ${wanted}`);
        }
    }

    private async act(name: string, value: string): Promise<unknown> {
        const { action, file } = this.fileOf(name);
        if (action.opposite) await this.options.undo.add(this.step(action.opposite));
        let result: string;
        try {
            result = await this.send(file, action.does, value);
        } catch (error) {
            throw new Error(`"${name}" failed on the computer: ${(error as Error).message}`);
        }
        if (action.files === RADIO) await this.radioState(action.does);
        if (action.restores) await this.options.undo.done(this.step(action.restores));
        return name === 'hosts' || name === 'replacedHosts' ? Number(result) : result;
    }

    run(name: string, value = ''): Promise<unknown> {
        return name === 'observe' ? this.observe() : this.act(name, value);
    }

    private async observe(): Promise<void> {
        const { platform, config, clock } = this.options;
        const file = platform === 'windows' ? 'observe.ps1' : 'observe.py';
        const running = this.options.start(config.shell, this.input(file, 'observe', ''));
        const observer: Observer = {
            lines: [],
            ready: false,
            ended: false,
            done: Promise.resolve(),
            end: running.end,
        };
        observer.done = (async () => {
            for await (const line of running.lines) {
                observer.lines.push(line);
                observer.ready ||= line.trim() === 'observer ready';
            }
            observer.ended = true;
        })();
        this.observer = observer;
        await waitFor(() => (observer.ready ? true : null), { what: 'observer ready', clock });
    }

    hostExits(): HostExit[] {
        return parseObserver((this.observer?.lines ?? []).join('\n'));
    }

    async endObserver(): Promise<HostExit[]> {
        const observer = this.observer;
        if (!observer) return [];
        if (observer.ended) {
            // Once is enough: the next case has no part in it.
            this.observer = null;
            throw new Error('the observer ended before it was asked to');
        }
        const file = this.options.platform === 'windows' ? 'stop.ps1' : 'stop.sh';
        await this.send(file, 'stop');
        // The script deletes the stop file when it starts, so a stop sent too early is lost.
        let ended = false;
        void observer.done.then(() => (ended = true));
        const { clock } = this.options;
        const wait = { what: 'the end of the observer', clock, timeout: OBSERVER_LIMIT };
        await waitFor(() => (ended ? true : null), wait).catch(() => undefined);
        observer.end();
        this.observer = null;
        return parseObserver(observer.lines.join('\n'));
    }

    async clock(): Promise<number> {
        return Number(await this.send(HOST[this.options.platform], 'clock'));
    }

    hostHash(): Promise<string> {
        return this.send(HOST[this.options.platform], 'hash');
    }

    async clipboardHolds(text: string): Promise<boolean> {
        const answer = await this.send(BROWSER[this.options.platform], 'compare', text);
        if (answer !== 'same' && answer !== 'different') {
            throw new Error('the clipboard of the computer was not compared');
        }
        return answer === 'same';
    }
}

export function computer(options: Options): ComputerControl {
    return new ShellComputer(options);
}

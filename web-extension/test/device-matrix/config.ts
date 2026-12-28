// The private configuration of the devices. It lives outside the repository.

import { existsSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

import type { PhoneRole, Platform } from './case.ts';
import { computerId } from './hold.ts';

export interface Computer {
    shell: string[];
    copy: string[];
    folder: string;
    browser: string;
    gui?: string;
    tunnel: string[];
    cdp: string;
    extensionId: string;
}

export interface Config {
    phones: Record<PhoneRole, { serial: string }>;
    app: string;
    computers: Partial<Record<Platform, Computer>>;
}

type Data = Record<string, unknown>;

const LISTS = ['shell', 'copy', 'tunnel'];
const TEXTS = ['folder', 'browser', 'cdp'];
const PLATFORMS: Platform[] = ['windows', 'macos'];

const isText = (value: unknown): boolean => typeof value === 'string' && value !== '';
const isList = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const object = (value: unknown): Data => (value ?? {}) as Data;

function needed(platform: Platform, setup: boolean): [string, (v: unknown) => boolean][] {
    const fields: [string, (v: unknown) => boolean][] = [
        ...LISTS.map((name): [string, typeof isList] => [name, isList]),
        ...TEXTS.map((name): [string, typeof isText] => [name, isText]),
    ];
    if (platform === 'macos') fields.push(['gui', isText]);
    if (!setup) fields.push(['extensionId', isText]);
    return fields;
}

function computerProblems(platform: Platform, data: Data, setup: boolean): string[] {
    const known = new Set([...LISTS, ...TEXTS, 'gui', 'extensionId']);
    const unknown = Object.keys(data)
        .filter((key) => !known.has(key))
        .map((key) => `unknown field ${platform}.${key}`);
    const missing = needed(platform, setup)
        .filter(([name, check]) => !check(data[name]))
        .map(([name]) => `missing field ${platform}.${name}`);
    const cdp = data.cdp;
    const near =
        typeof cdp !== 'string' || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(cdp);
    return [
        ...unknown,
        ...missing,
        ...(near ? [] : [`${platform}.cdp must be a loopback address`]),
    ];
}

function problemsOf(data: Data, { setup, platform: chosen }: Want): string[] {
    const phones = object(data.phones);
    const computers = object(data.computers);
    const problems = isText(data.app) ? [] : ['missing field app'];
    for (const role of ['a', 'b']) {
        if (!isText(object(phones[role]).serial))
            problems.push(`missing field phones.${role}.serial`);
    }
    const present = PLATFORMS.filter((platform) => computers[platform] !== undefined);
    if (present.length === 0) problems.push('missing field computers');
    for (const platform of present) {
        const unused = chosen !== undefined && chosen !== platform;
        const data = object(computers[platform]);
        problems.push(...computerProblems(platform, data, setup || unused));
    }
    const addresses = present.map((p) => computerId(String(object(computers[p]).cdp)));
    if (new Set(addresses).size !== addresses.length) {
        problems.push('two computers have the same address');
    }
    return problems;
}

interface Want {
    setup: boolean;
    /** The computer of the run; without it, every computer must be ready for a run. */
    platform?: Platform;
}

/** The parser's own message would quote the file, which holds serials and ids. */
function read(text: string): Data {
    try {
        return JSON.parse(text) as Data;
    } catch {
        throw new Error('the configuration file is not valid JSON');
    }
}

export function parseConfig(text: string, options: Want = { setup: false }): Config {
    const data = read(text);
    const problems = problemsOf(data, options);
    if (problems.length > 0) throw new Error(`configuration: ${problems.join(', ')}`);
    return data as unknown as Config;
}

export function configPath(env: NodeJS.ProcessEnv, home: string): string {
    return env.VELES_DEVICES ?? join(home, '.config', 'veles-devices.json');
}

/** The real paths of `git worktree list --porcelain`; a deleted one stays listed until pruned. */
export function workTreesOf(list: string): string[] {
    const paths = [...list.matchAll(/^worktree (.*)$/gm)].map((found) => found[1]);
    return paths.filter((path) => existsSync(path)).map((path) => realpathSync(path));
}

/** Refuses a file inside a work tree of the repository; `workTrees` holds real paths. */
export function refuseInside(path: string, workTrees: string[]): void {
    const real = realpathSync(path);
    if (workTrees.some((tree) => real.startsWith(`${tree}${sep}`))) {
        throw new Error('the configuration file lies inside a work tree of the repository');
    }
}

const PLAIN = new Set(['powershell', 'command', 'python3']);

const words = (command: string[]): string[] =>
    command.filter((word) => word.length >= 6 && !word.startsWith('-') && !PLAIN.has(word));

function computerSecrets(computer: Computer): string[] {
    const { shell, copy, tunnel, folder, browser, gui, extensionId } = computer;
    const commands = [...words(shell), ...words(copy), ...words(tunnel)];
    return [...commands, folder, browser, gui ?? '', extensionId ?? ''];
}

export function configSecrets(config: Config): string[] {
    const serials = [config.phones.a.serial, config.phones.b.serial];
    const computers = Object.values(config.computers).flatMap(computerSecrets);
    return [...new Set([...serials, ...computers])].filter((secret) => secret !== '');
}

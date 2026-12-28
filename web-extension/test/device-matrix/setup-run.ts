// What a run needs before its first step: the configuration, the holds, the devices and the
// identity of the setup.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';

import type { Case, PhoneRole, Platform, Step } from './case.ts';
import { Codes } from './codes.ts';
import { computer, start } from './computer.ts';
import {
    configPath,
    parseConfig,
    refuseInside,
    workTreesOf,
    type Computer,
    type Config,
} from './config.ts';
import type { Devices } from './device-steps.ts';
import { exec } from './exec.ts';
import { computerId, holdDevices, holdName } from './hold.ts';
import { Loader, Usage } from './load.ts';
import { fileJournal, Opposites } from './outside.ts';
import { phone, type Phone } from './phone.ts';
import { identity } from './rehearsal.ts';
import { usedConfig, usedFiles } from './uses.ts';
import { waitFor, type Clock } from './waits.ts';

export interface Loaded {
    config: Config;
    text: string;
    platform: Platform;
}

function workTrees(): string[] {
    const list = execFileSync('git', ['worktree', 'list', '--porcelain'], {
        cwd: import.meta.dirname,
        encoding: 'utf8',
    });
    return workTreesOf(list);
}

/** The configuration with the chosen computer; null when there is no file. */
export async function loadConfig(
    platform: Platform | null,
    options = { setup: false },
): Promise<Loaded | null> {
    if (platform === null) return null;
    const path = configPath(process.env, homedir());
    refuseInside(path, workTrees());
    const text = await readFile(path, 'utf8');
    const config = parseConfig(text, { ...options, platform });
    if (!config.computers[platform])
        throw new Error(`no ${platform} computer in the configuration`);
    return { config, text, platform };
}

export function chosen({ config, platform }: Loaded): Computer {
    const found = config.computers[platform];
    if (!found) throw new Error(`no ${platform} computer in the configuration`);
    return found;
}

/** Every phone and the computer, or without a configuration the browser's computer alone. */
export function hold(loaded: Loaded | null): Promise<{ release(): Promise<void> }> {
    if (loaded) {
        const { config } = loaded;
        return holdDevices([
            { role: 'phone a', id: config.phones.a.serial },
            { role: 'phone b', id: config.phones.b.serial },
            { role: 'computer', id: computerId(chosen(loaded).cdp) },
        ]);
    }
    const endpoint = process.env.VELES_BROWSER_CDP;
    return holdDevices(endpoint ? [{ role: 'computer', id: computerId(endpoint) }] : []);
}

/** Starts the tunnel of the computer, when it has one. */
export function startTunnel(loaded: Loaded): () => void {
    const config = chosen(loaded);
    const running = config.tunnel.length > 0 ? start(config.tunnel, '') : null;
    return () => running?.end();
}

/** Waits for the browser behind the tunnel. */
export async function browserUp(loaded: Loaded, clock: Clock): Promise<void> {
    const config = chosen(loaded);
    await waitFor(
        () =>
            fetch(`${config.cdp}/json/version`).then(
                () => true,
                () => null,
            ),
        { what: 'the browser of the computer', clock },
    );
}

export interface Attached {
    devices: Devices;
    phones: Record<PhoneRole, Phone>;
    opposites: Opposites;
    /** What the case used of the modules and scripts, for its rehearsal. */
    usage: Usage;
}

export function devices(
    loaded: Loaded,
    clock: Clock,
    secret: (text: string) => void,
    act: (step: Step) => Promise<void>,
): Attached {
    const { config, platform } = loaded;
    const pc = chosen(loaded);
    const journal = (id: string) => fileJournal(process.env, homedir(), holdName(id));
    const opposites = new Opposites(
        {
            a: journal(config.phones.a.serial),
            b: journal(config.phones.b.serial),
            computer: journal(computerId(pc.cdp)),
        },
        act,
    );
    const usage = new Usage();
    const loader = new Loader(usage);
    const make = (role: PhoneRole) =>
        phone({
            role,
            serial: config.phones[role].serial,
            app: config.app,
            exec,
            clock,
            secret,
            undo: opposites,
            loader,
        });
    const phones = { a: make('a'), b: make('b') };
    const made = computer({
        platform,
        config: pc,
        exec,
        start,
        clock,
        undo: opposites,
        usage,
    });
    return {
        phones,
        opposites,
        usage,
        devices: {
            platform,
            phone: (role) => phones[role],
            computer: made,
            codes: new Codes(Math.random, secret),
            undo: opposites,
        },
    };
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** The files of the extension as the browser serves them. */
async function extensionFiles(page: Page) {
    return page.evaluate(async () => {
        const read = async (path: string) => (await fetch(chrome.runtime.getURL(path))).text();
        const html = await read('connector.html');
        const scripts = [...html.matchAll(/(?:src|href)="\/?([^"]+\.js)"/g)].map((m) => m[1]);
        const files: Record<string, string> = {};
        for (const path of ['manifest.json', 'background.js', 'connector.html', ...scripts]) {
            files[path] = await read(path);
        }
        return files;
    });
}

/** The files of the tool that the case uses, by their hashes. */
export function usedBy(test: Case, platform: Platform): Record<string, string> {
    const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8');
    return usedFiles(test, platform, read);
}

export async function identityOf(input: {
    test: Case;
    caseText: string;
    tap: boolean;
    loaded: Loaded;
    attached: Attached;
    page: Page;
    browser: string;
}): Promise<string> {
    const { test, caseText, tap, loaded, attached, page, browser } = input;
    const phones: Record<string, string> = {};
    for (const role of ['a', 'b'] as const) {
        const facts = await attached.phones[role].facts();
        phones[role] = `${facts.version} ${facts.updated}`;
    }
    const files = await extensionFiles(page);
    return identity({
        caseText,
        platform: loaded.platform,
        tap,
        tool: usedBy(test, loaded.platform),
        config: usedConfig(loaded.config, loaded.platform),
        phones,
        browser,
        extension: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha256(v)])),
        host: await attached.devices.computer.hostHash(),
    });
}

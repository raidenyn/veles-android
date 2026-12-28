// `npm run device-setup -- up|down --computer windows|macos` makes and removes the test setup on a
// computer: the folder, the test browser with the extension, the host and its registration.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

import type { Platform, Step } from './case.ts';
import { endStarted, remoteInput, start } from './computer.ts';
import { configPath, configSecrets, type Computer } from './config.ts';
import { exec } from './exec.ts';
import { computerId, holdName } from './hold.ts';
import { fileJournal, onSignals } from './outside.ts';
import { withoutSecrets } from './store.ts';
import {
    chosen,
    devices,
    hold,
    loadConfig,
    browserUp,
    startTunnel,
    type Attached,
    type Loaded,
} from './setup-run.ts';
import {
    acceptedRequirement,
    debugPort,
    setupPlan,
    withExtensionId,
    type Direction,
    type SetupStep,
} from './setup-plan.ts';
import { realClock } from './waits.ts';

const USAGE = 'usage: setup.ts up|down --computer windows|macos';
const HERE = import.meta.dirname;
const REPOSITORY = resolve(HERE, '../../..');
const RULE = join(REPOSITORY, '.agents/rules/native-bridge-test-app-tcc.md');

interface Context {
    direction: Direction;
    platform: Platform;
    config: Computer;
    loaded: Loaded;
    attached: Attached;
    id: string;
    release(): Promise<void>;
    closing: (() => unknown)[];
}

/** Runs one action of the setup script; its `result` line, or an error with what it said last. */
async function remote(context: Context, action: string, value = ''): Promise<string> {
    const { platform, config } = context;
    const file = platform === 'windows' ? 'setup.ps1' : 'setup.sh';
    const running = start(config.shell, remoteInput(platform, config, { file, action, value }));
    const said: string[] = [];
    for await (const line of running.lines) said.push(line);
    const result = said.find((line) => line.startsWith('result '));
    if (result === undefined) {
        throw new Error(`"${action}" failed on the computer: ${said.slice(-5).join(' | ')}`);
    }
    return result.slice('result '.length).trim();
}

const emptyList = (context: Context): Promise<void> =>
    fileJournal(process.env, homedir(), holdName(computerId(context.config.cdp))).write([]);

async function recover(context: Context): Promise<void> {
    // With the folder gone, nothing on the computer is left to put back.
    if (context.direction === 'down' && (await remote(context, 'exists')) === 'no') {
        await emptyList(context);
    }
    const { left } = await context.attached.opposites.recover('phones and computer');
    if (left.length > 0) throw new Error(`cannot put back: ${left.join(', ')}`);
}

async function refuseExisting(context: Context): Promise<void> {
    if ((await remote(context, 'exists')) === 'yes') {
        throw new Error('the folder exists already: run "down" first');
    }
}

async function copy(context: Context, from: string, name: string): Promise<void> {
    const { folder, copy: command } = context.config;
    const argv = command.map((word) =>
        word.replace('{from}', from).replace('{to}', `${folder}/${name}`),
    );
    await exec(argv, { timeout: 600_000 });
}

async function copyFiles(context: Context): Promise<void> {
    const local = await mkdtemp(join(tmpdir(), 'veles-setup-'));
    try {
        const extension = join(local, 'ext.tar.gz');
        const host = join(local, 'host.tar.gz');
        await exec(['npm', 'run', 'build', '--prefix', join(REPOSITORY, 'web-extension')], {
            timeout: 600_000,
        });
        const dist = join(REPOSITORY, 'web-extension/dist');
        await exec(['tar', '-czf', extension, '-C', dist, '.']);
        const sources = ['archive', '--format=tar.gz', '-o', host, 'HEAD', 'native-bridge/host'];
        await exec(['git', '-C', REPOSITORY, ...sources]);
        await remote(context, 'prepare');
        await copy(context, extension, 'ext.tar.gz');
        await copy(context, host, 'host.tar.gz');
        await remote(context, 'unpack');
    } finally {
        await rm(local, { recursive: true, force: true });
    }
}

async function startBrowser(context: Context): Promise<void> {
    await remote(context, 'args', debugPort(context.config.tunnel));
    await context.attached.devices.computer.run('startBrowser');
    context.closing.push(startTunnel(context.loaded));
    await browserUp(context.loaded, realClock);
}

async function loadExtension(context: Context): Promise<void> {
    const root = await remote(context, 'root');
    const path = context.platform === 'windows' ? `${root}\\ext` : `${root}/ext`;
    const browser = await chromium.connectOverCDP(context.config.cdp);
    try {
        const session = await browser.newBrowserCDPSession();
        ({ id: context.id } = await session.send('Extensions.loadUnpacked', { path }));
    } finally {
        await browser.close();
    }
}

async function writeExtensionId(context: Context): Promise<void> {
    const path = configPath(process.env, homedir());
    const text = await readFile(path, 'utf8');
    await writeFile(path, withExtensionId(text, context.platform, context.id));
}

async function checkSignature(context: Context): Promise<void> {
    const requirement = acceptedRequirement(await readFile(RULE, 'utf8'));
    await remote(context, 'check', requirement);
}

/** Pairs both phones by the committed case, which holds the devices itself. */
async function pair(context: Context): Promise<void> {
    await context.release();
    const output = await mkdtemp(join(tmpdir(), 'veles-pair-'));
    const run = [join(HERE, 'run.ts'), join(HERE, 'cases/pair-phones.json'), output];
    const child = spawn(process.execPath, [...run, '--computer', context.platform], {
        stdio: 'inherit',
    });
    const [code] = (await once(child, 'exit')) as [number | null];
    if (code !== 0) throw new Error('the phones were not paired');
    await rm(output, { recursive: true, force: true });
}

const done = async (context: Context, action: string, value = ''): Promise<void> => {
    await remote(context, action, value);
};

// `hold` is taken before the context exists, so that nothing is touched without it.
const STEPS: Record<SetupStep, (context: Context) => Promise<unknown>> = {
    hold: () => Promise.resolve(),
    recover,
    refuseExisting,
    copyFiles,
    startBrowser,
    loadExtension,
    writeExtensionId,
    buildHost: (context) => done(context, 'build', context.id),
    bundleHost: (context) => done(context, 'bundle'),
    checkSignature,
    secondCopy: (context) => done(context, 'second'),
    keepRegistration: (context) => done(context, 'keep'),
    register: (context) => done(context, 'register', context.id),
    pair,
    endProcesses: (context) => done(context, 'end'),
    restoreRegistration: (context) => done(context, 'unregister'),
    removeFolder: (context) => done(context, 'remove'),
    emptyList,
};

/** The opposites that a setup can put back: those of a phone and of the computer. */
function actOn(attached: () => Attached): (step: Step) => Promise<void> {
    return async (step) => {
        const { phones, devices: all } = attached();
        if (step.do === 'phone') await phones[step.phone ?? 'a'].run(step.action ?? '', step.value);
        else await all.computer.run(step.action ?? '', step.value);
    };
}

async function open(direction: Direction, platform: Platform): Promise<Context> {
    const loaded = await loadConfig(platform, { setup: true });
    if (!loaded) throw new Error('no configuration');
    const held = await hold(loaded);
    const act = actOn(() => attached);
    const attached: Attached = devices(loaded, realClock, () => undefined, act);
    let released = false;
    const release = async (): Promise<void> => {
        if (!released) await held.release();
        released = true;
    };
    const config = chosen(loaded);
    return { direction, platform, loaded, config, attached, id: '', release, closing: [] };
}

function parse(args: string[]): { direction: Direction; platform: Platform } {
    const [direction, flag, platform] = args;
    const known = direction === 'up' || direction === 'down';
    if (!known || flag !== '--computer') throw new Error(USAGE);
    if (platform !== 'windows' && platform !== 'macos') throw new Error(USAGE);
    return { direction, platform };
}

async function main(): Promise<void> {
    const { direction, platform } = parse(process.argv.slice(2));
    const context = await open(direction, platform);
    let step: SetupStep = 'hold';
    // The tunnel and a remote build are out of the reach of Ctrl+C, so they are ended here.
    onSignals(process, () => {
        endStarted();
        process.exit(130);
    });
    try {
        for (step of setupPlan(direction, platform)) {
            console.log(step);
            await STEPS[step](context);
        }
        console.log(`${direction}: done`);
    } catch (error) {
        const secrets = context.loaded ? configSecrets(context.loaded.config) : [];
        console.error(`${step}: ${withoutSecrets((error as Error).message, secrets)}`);
        process.exitCode = 1;
    } finally {
        for (const end of context.closing.splice(0)) await end();
        await context.release();
    }
}

await main();

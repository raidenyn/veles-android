// The driver of the device matrix: it runs one case against the unmodified built extension and
// writes what crossed the port, redacted. Raw messages stay in its memory. Test tool, not product
// code. Usage: see README.md.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

import { isClean, judge, redact, withHint } from './judge.ts';
import { installTap, type LogEntry, type TapControls } from './tap.ts';

const HOST_NAME = 'me.nagaev.veles.bridge';
const TRUST_KEY = 'veles.trust.v1';
const HERE = import.meta.dirname;
const DIST = resolve(HERE, '../../dist');

interface Step {
    do: string;
    action?: string;
    row?: number;
    text?: string;
    name?: string;
    type?: string;
    port?: number;
    shape?: 'windows' | 'macos';
    device?: string;
    indexes?: number[];
    target?: 'old' | 'current';
    oldPort?: number;
    timeout?: number;
}

interface Case {
    steps: Step[];
    /** Texts that must not be stored, beside the ones the driver sees itself. */
    secrets?: string[];
}

interface Options {
    output: string;
    tap: boolean;
    fakeHost: boolean;
}

interface Browser {
    context: BrowserContext;
    extensionId: string;
    close(): Promise<void>;
}

type TapWindow = Window & {
    __velesTap?: TapControls;
    __velesTapReport(entry: LogEntry): Promise<void>;
};

/** Runs in the page: overwrites the texts, and returns what puts them back. */
function hideTexts(secrets: string[]): () => void {
    const changed: [Node, string][] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const before = node.textContent ?? '';
        let after = before.replace(/[0-9a-f]{32,}/gi, '[hex]');
        for (const secret of secrets) after = after.replaceAll(secret, '[redacted]');
        if (after === before) continue;
        changed.push([node, before]);
        node.textContent = after;
    }
    return () => {
        for (const [node, before] of changed) node.textContent = before;
    };
}

class Run {
    readonly entries: LogEntry[] = [];
    readonly secrets = new Set<string>();
    private readonly pages: Page[] = [];
    private readonly devices = new Map<string, string>();
    /** The page's own port numbers to the numbers of the log. */
    private readonly ports = new Map<Page, Map<number, number>>();
    private opened = 0;
    private lastText = '';
    private readonly browser: Browser;
    private readonly options: Options;

    constructor(browser: Browser, options: Options) {
        this.browser = browser;
        this.options = options;
    }

    private log(dir: LogEntry['dir'], data: unknown, port = 0): void {
        this.entries.push({ at: Date.now(), port, dir, by: 'driver', data });
    }

    private record(page: Page, entry: LogEntry): void {
        const numbers = this.ports.get(page) ?? new Map<number, number>();
        this.ports.set(page, numbers);
        if (entry.dir === 'open') numbers.set(entry.port, ++this.opened);
        this.entries.push({ ...entry, port: numbers.get(entry.port) ?? 0 });
    }

    async prepare(): Promise<void> {
        if (!this.options.tap) return;
        const { context } = this.browser;
        await context.exposeBinding('__velesTapReport', ({ page }, entry: LogEntry) =>
            this.record(page, entry),
        );
        await context.addInitScript(`
            if (location.protocol === 'chrome-extension:' && location.pathname === '/connector.html') {
                window.__velesTap = (${installTap.toString()})(
                    chrome.runtime, (entry) => void window.__velesTapReport(entry), Date.now);
            }`);
    }

    private url(path: string): string {
        return `chrome-extension://${this.browser.extensionId}/${path}`;
    }

    private get page(): Page {
        const page = this.pages.at(-1);
        if (page === undefined) throw new Error('no connector page is open');
        return page;
    }

    private async open(): Promise<void> {
        const page = await this.browser.context.newPage();
        this.pages.push(page);
        await page.goto(this.url('connector.html'));
    }

    /** Reads what the page shows, without the codes, and learns the names it must not store. */
    async readPage(): Promise<void> {
        const page = this.pages.at(-1);
        if (page === undefined || page.isClosed()) return;
        const seen = await page
            .evaluate(() => {
                const all = (selector: string): string[] =>
                    [...document.querySelectorAll<HTMLElement>(selector)].map((e) => e.innerText);
                let text = document.body.innerText;
                for (const codes of all('#code-list')) {
                    if (codes !== '') text = text.replace(codes, '[codes]');
                }
                const names = '#phone-list li > :nth-child(-n+2), #device-list li > :first-child';
                return { text, names: all(names) };
            })
            .catch(() => null);
        if (seen === null) return;
        for (const name of seen.names) if (name !== '') this.secrets.add(name);
        if (seen.text === this.lastText) return;
        this.lastText = seen.text;
        this.log(
            'page',
            seen.text.split('\n').filter((line) => line !== ''),
        );
    }

    private async click(step: Step): Promise<void> {
        const buttons = this.page.locator(`[data-action="${step.action}"]:visible`);
        await buttons.nth(step.row ?? 0).click();
    }

    private async waitText(step: Step): Promise<void> {
        await this.page.waitForFunction(
            (text) => document.body.innerText.includes(text),
            step.text ?? '',
            { timeout: step.timeout ?? 30_000 },
        );
    }

    /** Waits for a message of the given type and direction on the given port or a later one. */
    private async waitMessage(dir: 'in' | 'out', step: Step): Promise<void> {
        const limit = Date.now() + (step.timeout ?? 30_000);
        const found = (entry: LogEntry): boolean =>
            entry.dir === dir &&
            entry.port >= (step.port ?? 1) &&
            (entry.data as { type?: string }).type === step.type;
        while (!this.entries.some(found)) {
            if (Date.now() > limit) throw new Error(`no ${step.type} message (${dir})`);
            await delay(50);
        }
    }

    private async control(step: Step): Promise<void> {
        const call = {
            name: step.name as keyof TapControls,
            args: [step.oldPort ?? 1, step.indexes ?? [], step.target ?? 'current'] as const,
        };
        await this.page.evaluate(({ name, args }) => {
            const tap = (window as unknown as TapWindow).__velesTap;
            if (tap === undefined) throw new Error('the tap is not installed');
            if (name === 'replay') tap.replay(args[0], [...args[1]], args[2]);
            else tap[name]();
        }, call);
    }

    private async closeTab(): Promise<void> {
        const page = this.page;
        this.pages.pop();
        await page.close();
        await delay(500);
        this.endPorts(this.ports.get(page)?.values() ?? []);
    }

    /** Ends the ports whose own report of the end did not arrive. */
    endPorts(ports: Iterable<number>): void {
        for (const port of ports) {
            const ended = this.entries.some((e) => e.port === port && e.dir === 'end');
            if (!ended) this.log('end', null, port);
        }
    }

    get allPorts(): number[] {
        return Array.from({ length: this.opened }, (_, index) => index + 1);
    }

    private async stopWorkers(): Promise<void> {
        const session = await this.browser.context.newCDPSession(this.page);
        const stopped = new Promise<void>((done) => {
            session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
                if (versions.some((version) => version.runningStatus === 'stopped')) done();
            });
        });
        await session.send('ServiceWorker.enable');
        await session.send('ServiceWorker.stopAllWorkers');
        const limit = delay(5_000, 'timeout', { ref: false });
        if ((await Promise.race([stopped, limit])) === 'timeout') {
            throw new Error('the worker did not stop');
        }
        await session.detach();
    }

    /** Takes the picture with the known names and ids overwritten, and the codes covered. */
    private async screenshot(step: Step): Promise<void> {
        await this.readPage();
        const restore = await this.page.evaluateHandle(hideTexts, [...this.secrets]);
        try {
            await this.page.screenshot({
                path: join(this.options.output, `${step.name}.png`),
                fullPage: true,
                mask: [this.page.locator('#code-list, [data-testid^="veles-"]')],
            });
        } finally {
            await restore.evaluate((undo) => undo());
        }
    }

    private async pause(step: Step): Promise<void> {
        const lines = createInterface({ input: process.stdin, output: process.stdout });
        await lines.question(`${step.text ?? 'Act, then press Enter.'}\n`);
        lines.close();
    }

    /** The raw handle of the device of a phone row, or of the newest one found. */
    private deviceHandle(connection: string | null): string {
        type Data = Record<string, string | undefined>;
        const events = this.entries.filter((e) => e.dir === 'in').map((e) => e.data as Data);
        const posts = this.entries.filter((e) => e.dir === 'out').map((e) => e.data as Data);
        let handle: string | undefined;
        if (connection === null) {
            handle = events.findLast((e) => e.type === 'device_found')?.device_handle;
        } else {
            const connected = events.findLast(
                (e) => e.type === 'connected' && e.connection_handle === connection,
            );
            handle = posts.find((p) => p.request_id === connected?.request_id)?.device_handle;
        }
        if (handle === undefined) throw new Error('no device handle to keep');
        return handle;
    }

    private async keepDevice(step: Step): Promise<void> {
        let connection: string | null = null;
        if (step.row !== undefined) {
            const row = this.page.locator('#phone-list li').nth(step.row);
            connection = await row
                .locator('[data-action="disconnect"]')
                .getAttribute('data-handle');
        }
        this.devices.set(step.name ?? 'device', this.deviceHandle(connection));
    }

    private async debugConnect(step: Step): Promise<void> {
        const handle = this.devices.get(step.device ?? 'device');
        if (handle === undefined) throw new Error('no kept device of that name');
        const id = randomBytes(16).toString('hex');
        await this.page.evaluate(async (peerId) => {
            const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
            const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
            const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
            const hex = Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('');
            if (globalThis.velesDebug === undefined) throw new Error('not a development build');
            await globalThis.velesDebug.injectPeer(peerId, hex);
        }, id);
        this.log('action', { action: 'debugConnect' });
        // Not awaited: the case acts while the connect is open.
        void this.page
            .evaluate(
                ([device, peer]) => globalThis.velesDebug?.connect(device, peer),
                [handle, id],
            )
            .then(
                () => this.log('action', { action: 'debugConnect settled' }),
                () => this.log('action', { action: 'debugConnect failed' }),
            );
    }

    /** Changes the stored address of one phone, while no connector page holds the store. */
    private async setHint(step: Step): Promise<void> {
        if (this.pages.length > 0) throw new Error('setHint needs all connector pages closed');
        const hint =
            step.shape === 'macos'
                ? `macos:${randomUUID()}`
                : `winrt:${randomBytes(6).toString('hex')}:0`;
        this.secrets.add(hint);
        const page = await this.browser.context.newPage();
        await page.goto(this.url('options.html'));
        type Stored = Parameters<typeof withHint>[0];
        const stored = await page.evaluate(
            async (key) => (await chrome.storage.local.get(key))[key],
            TRUST_KEY,
        );
        const peer = (stored as Stored | undefined)?.peers[step.row ?? 0];
        if (peer === undefined) throw new Error('no stored phone in that row');
        const changed = withHint(stored as Stored, peer.installationId, hint);
        await page.evaluate(
            ([key, value]) => chrome.storage.local.set({ [key as string]: value }),
            [TRUST_KEY, changed] as const,
        );
        await page.close();
    }

    private readonly commands: Record<string, (step: Step) => Promise<void> | void> = {
        open: () => this.open(),
        newTab: () => this.open(),
        closeTab: () => this.closeTab(),
        click: (step) => this.click(step),
        text: (step) => this.waitText(step),
        event: (step) => this.waitMessage('in', step),
        posted: (step) => this.waitMessage('out', step),
        control: (step) => this.control(step),
        stopWorkers: () => this.stopWorkers(),
        screenshot: (step) => this.screenshot(step),
        pause: (step) => this.pause(step),
        mark: (step) => this.log('action', { action: step.text }),
        keepDevice: (step) => this.keepDevice(step),
        debugConnect: (step) => this.debugConnect(step),
        removeDebugPeer: async (step) => {
            const rows = this.page.locator('#phone-list li');
            const row = step.row === undefined ? rows.last() : rows.nth(step.row);
            await row.locator('[data-action="ask_remove"]').click();
            await this.page.locator('[data-action="confirm_remove"]').click();
        },
        setHint: (step) => this.setHint(step),
    };

    async step(step: Step): Promise<void> {
        const command = this.commands[step.do];
        if (command === undefined) throw new Error(`unknown command ${step.do}`);
        if (!this.options.tap && step.do === 'control') return;
        await command(step);
    }
}

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

async function store(run: Run, options: Options): Promise<boolean> {
    const raw = run.entries.map((entry) => JSON.stringify(entry)).join('\n');
    const lines = redact(run.entries, [...run.secrets]).map((e) => JSON.stringify(e));
    await writeFile(join(options.output, 'log.jsonl'), `${lines.join('\n')}\n`);
    if (!options.tap) return true;
    const judgement = judge(run.entries);
    const sources: Record<string, string> = {};
    for (const file of ['tap.ts', 'judge.ts', 'run.ts']) {
        sources[file] = sha256(await readFile(join(HERE, file)));
    }
    const clean = isClean(judgement);
    await writeFile(
        join(options.output, 'judgement.json'),
        `${JSON.stringify({ clean, judgement, rawLog: sha256(raw), sources }, null, 4)}\n`,
    );
    return clean;
}

/** Attaches to a Chrome over a loopback tunnel, and loads the extension there when told to. */
async function attach(endpoint: string): Promise<Browser> {
    const remote = await chromium.connectOverCDP(endpoint);
    let extensionId = process.env.VELES_EXTENSION_ID;
    const path = process.env.VELES_EXTENSION_PATH;
    if (path !== undefined) {
        const session = await remote.newBrowserCDPSession();
        ({ id: extensionId } = await session.send('Extensions.loadUnpacked', { path }));
    }
    if (extensionId === undefined) {
        throw new Error('set VELES_EXTENSION_PATH or VELES_EXTENSION_ID');
    }
    return { context: remote.contexts()[0], extensionId, close: () => remote.close() };
}

async function launch(fakeHost: boolean): Promise<Browser> {
    const temporary = await mkdtemp(join(tmpdir(), 'veles-device-matrix-'));
    const profile = join(temporary, 'profile');
    const context = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.VELES_TEST_CHROMIUM,
        headless: true,
        args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox'],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = new URL(worker.url()).host;
    if (fakeHost) await registerFakeHost(temporary, profile, extensionId);
    const close = async (): Promise<void> => {
        await context.close();
        await rm(temporary, { recursive: true, force: true });
    };
    return { context, extensionId, close };
}

async function registerFakeHost(folder: string, profile: string, id: string): Promise<void> {
    const launcher = join(folder, 'fake-host.sh');
    const host = join(HERE, 'fake-host.ts');
    await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${host}"\n`);
    await chmod(launcher, 0o755);
    const hosts = join(profile, 'NativeMessagingHosts');
    await mkdir(hosts, { recursive: true });
    const manifest = {
        name: HOST_NAME,
        description: 'made-up host of the device tool',
        path: launcher,
        type: 'stdio',
        allowed_origins: [`chrome-extension://${id}/`],
    };
    await writeFile(join(hosts, `${HOST_NAME}.json`), JSON.stringify(manifest));
}

async function drive(run: Run, steps: Step[]): Promise<void> {
    let reading = true;
    // Five times a second, while the steps run.
    const reader = (async () => {
        while (reading) {
            await run.readPage();
            await delay(200);
        }
    })();
    try {
        for (const step of steps) await run.step(step);
    } finally {
        await run.readPage();
        reading = false;
        await reader;
    }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const [casePath, output] = args.filter((arg) => !arg.startsWith('--'));
    if (casePath === undefined || output === undefined) {
        throw new Error('usage: run.ts <case.json> <output folder> [--fake-host] [--no-tap]');
    }
    const options: Options = {
        output,
        tap: !args.includes('--no-tap'),
        fakeHost: args.includes('--fake-host'),
    };
    const test = JSON.parse(await readFile(casePath, 'utf8')) as Case;
    await mkdir(output, { recursive: true });
    const endpoint = process.env.VELES_BROWSER_CDP;
    const browser =
        endpoint === undefined ? await launch(options.fakeHost) : await attach(endpoint);
    const run = new Run(browser, options);
    for (const secret of test.secrets ?? []) run.secrets.add(secret);
    let clean = false;
    try {
        await run.prepare();
        await drive(run, test.steps);
    } finally {
        await browser.close();
        run.endPorts(run.allPorts);
        clean = await store(run, options);
    }
    console.log(clean ? 'clean' : 'NOT clean: see judgement.json');
    if (!clean) process.exitCode = 1;
}

await main();

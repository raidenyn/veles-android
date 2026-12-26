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

import { judge, redact, replayIndexes, verdict, withHint, type Selection } from './judge.ts';
import { hideTexts, readShown, shownIsHidden } from './page.ts';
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
    events?: Selection;
    target?: 'old' | 'current';
    oldPort?: number;
    timeout?: number;
}

interface Case {
    steps: Step[];
    /** Texts that must not be stored, beside the ones the driver sees itself. */
    secrets?: string[];
    /** The case opens no port on purpose. */
    noPort?: boolean;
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

class Run {
    readonly entries: LogEntry[] = [];
    readonly secrets = new Set<string>();
    private readonly pages: Page[] = [];
    private readonly devices = new Map<string, string>();
    /** The page's own port numbers to the numbers of the log. */
    private readonly ports = new Map<Page, Map<number, number>>();
    private opened = 0;
    private lastText = '';
    /** For each wait: the place in the log behind its last match. */
    private readonly cursors = new Map<string, number>();
    completed = false;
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
        const seen = await page.evaluate(readShown).catch(() => null);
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
        const key = `${dir} ${step.type} ${step.port ?? 1}`;
        const found = (entry: LogEntry, index: number): boolean =>
            index >= (this.cursors.get(key) ?? 0) &&
            entry.dir === dir &&
            entry.port >= (step.port ?? 1) &&
            (entry.data as { type?: string }).type === step.type;
        let at = this.entries.findIndex(found);
        while (at < 0) {
            if (Date.now() > limit) throw new Error(`no ${step.type} message (${dir})`);
            await delay(50);
            at = this.entries.findIndex(found);
        }
        this.cursors.set(key, at + 1);
    }

    private async control(step: Step): Promise<void> {
        const name = step.name as keyof TapControls;
        const replay = name === 'replay' ? this.replayArgs(step) : null;
        await this.page.evaluate(
            ({ name, replay }) => {
                const tap = (window as unknown as TapWindow).__velesTap;
                if (tap === undefined) throw new Error('the tap is not installed');
                if (name !== 'replay') tap[name]();
                else if (replay !== null) tap.replay(...replay);
            },
            { name, replay },
        );
    }

    private replayArgs(step: Step): Parameters<TapControls['replay']> {
        const old = step.oldPort ?? 1;
        const local = [...(this.ports.get(this.page) ?? [])].find(([, port]) => port === old)?.[0];
        if (local === undefined) throw new Error(`the page has no port ${old}`);
        const indexes = replayIndexes(this.entries, old, step.events ?? 'all');
        return [local, indexes, step.target ?? 'current'];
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

    /** Takes the picture with names and ids overwritten and codes covered, or takes none. */
    private async screenshot(step: Step): Promise<void> {
        const covered = [
            '#code-list, [data-testid^="veles-"]',
            '#device-list li, #phone-list li > :nth-child(-n+2)',
        ].join(', ');
        for (let attempt = 0; attempt < 3; attempt += 1) {
            await this.readPage();
            const secrets = [...this.secrets];
            const restore = await this.page.evaluateHandle(hideTexts, secrets);
            try {
                const picture = await this.page.screenshot({
                    fullPage: true,
                    mask: [this.page.locator(covered)],
                });
                const hidden = await this.page.evaluate(
                    `(${shownIsHidden.toString()})(${JSON.stringify(secrets)}, ${JSON.stringify(covered)})`,
                );
                if (hidden !== true) continue;
                await writeFile(join(this.options.output, `${step.name}.png`), picture);
                return;
            } finally {
                await restore.evaluate((undo) => undo());
            }
        }
        throw new Error('the page kept writing names: no picture was taken');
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

    async steps(steps: Step[]): Promise<void> {
        for (const [index, step] of steps.entries()) {
            this.log('action', { step: index + 1, command: step.do });
            try {
                await this.step(step);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.log('action', { failed: index + 1, error: message });
                throw error;
            }
        }
        this.completed = true;
    }

    /**
     * Closes the pages of the run, also in a Chrome that the driver only attached to. What happens
     * from here on is not judged.
     */
    async cleanUp(): Promise<void> {
        const numbers = (page: Page): Iterable<number> => this.ports.get(page)?.values() ?? [];
        for (const page of this.pages) if (page.isClosed()) this.endPorts(numbers(page));
        this.log('action', { cleanup: true });
        for (const page of this.pages.splice(0)) {
            if (page.isClosed()) continue;
            await page.close();
            await delay(500);
            this.endPorts(numbers(page));
        }
    }

    get portCount(): number {
        return this.opened;
    }
}

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

async function store(run: Run, options: Options, test: Case): Promise<boolean> {
    const raw = run.entries.map((entry) => JSON.stringify(entry)).join('\n');
    const stored = redact(run.entries, [...run.secrets]);
    const lines = stored.map((entry) => JSON.stringify(entry));
    await writeFile(join(options.output, 'log.jsonl'), `${lines.join('\n')}\n`);
    if (!options.tap) return run.completed;
    const judgement = judge(run.entries);
    const sources: Record<string, string> = {};
    for (const file of ['tap.ts', 'judge.ts', 'page.ts', 'run.ts']) {
        sources[file] = sha256(await readFile(join(HERE, file)));
    }
    const facts = {
        completed: run.completed,
        ports: run.portCount,
        expectsNoPort: test.noPort === true,
    };
    const clean = verdict(judgement, facts);
    const result = { clean, ...facts, judgement, rawLog: sha256(raw), sources };
    await writeFile(join(options.output, 'judgement.json'), `${JSON.stringify(result, null, 4)}\n`);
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
        await run.steps(steps);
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
        await run.cleanUp();
        await browser.close();
        clean = await store(run, options, test);
    }
    console.log(clean ? 'clean' : 'NOT clean: see judgement.json');
    if (!clean) process.exitCode = 1;
}

await main();

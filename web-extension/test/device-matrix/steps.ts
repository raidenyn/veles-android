// The steps of a case in one browser. Raw messages stay in memory.

import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { CDPSession, Locator, Page } from 'playwright-core';

import type { Browser } from './browser.ts';
import type { Case, Step } from './case.ts';
import { DeviceSteps, type Devices } from './device-steps.ts';
import { nextMessage } from './observed.ts';
import { realClock, waitFor, type Clock } from './waits.ts';
import { replayIndexes, withHint } from './judge.ts';
import { hideTexts, readShown, shownIsHidden } from './page.ts';
import { namesToHide, takePicture, type PictureTarget } from './picture.ts';
import { installTap, type LogEntry, type TapControls } from './tap.ts';

const TRUST_KEY = 'veles.trust.v1';

export interface Options {
    output: string;
    tap: boolean;
    fakeHost: boolean;
    rehearsal?: boolean;
}

export interface Surroundings {
    devices?: Devices;
    clock?: Clock;
    /** Attaches to the browser again after it was started. */
    attach?: () => Promise<Browser>;
}

export type { Case, Step };

type TapWindow = Window & {
    __velesTap?: TapControls;
    __velesTapReport(entry: LogEntry): Promise<void>;
};

export class Run {
    readonly entries: LogEntry[] = [];
    readonly secrets = new Set<string>();
    private readonly pages: Page[] = [];
    private readonly handles = new Map<string, string>();
    /** The page's own port numbers to the numbers of the log. */
    private readonly ports = new Map<Page, Map<number, number>>();
    private opened = 0;
    private lastText = '';
    /** For each wait: the place in the log behind its last match. */
    private readonly cursors = new Map<string, number>();
    completed = false;
    private browser: Browser;
    private readonly options: Options;
    private readonly surroundings: Surroundings;
    readonly device = new DeviceSteps(this);
    /** When the driver got each entry, on its own clock. */
    private readonly arrivals = new WeakMap<LogEntry, number>();
    /** The steps of a rehearsal that read a state without judging it. */
    readonly unjudged: number[] = [];
    private current = 0;
    private madeUp = '';

    constructor(browser: Browser, options: Options, surroundings: Surroundings = {}) {
        this.browser = browser;
        this.options = options;
        this.surroundings = surroundings;
    }

    get clock(): Clock {
        return this.surroundings.clock ?? realClock;
    }

    get devices(): Devices | undefined {
        return this.surroundings.devices;
    }

    get rehearsal(): boolean {
        return this.options.rehearsal === true;
    }

    get extensionId(): string {
        return this.browser.extensionId;
    }

    notJudged(): void {
        this.unjudged.push(this.current);
    }

    note(data: unknown): void {
        this.log('action', data);
    }

    /** The entries with the driver's times, so that they can be compared with its clock. */
    timed(): LogEntry[] {
        return this.entries.map((entry) => ({
            ...entry,
            at: this.arrivals.get(entry) ?? entry.at,
        }));
    }

    openPage(): Page | undefined {
        const page = this.pages.at(-1);
        return page?.isClosed() ? undefined : page;
    }

    async newExtensionPage(path: string): Promise<Page> {
        const page = await this.browser.context.newPage();
        await page.goto(this.url(path));
        return page;
    }

    browserSession(): Promise<CDPSession> {
        const browser = this.browser.context.browser();
        if (!browser) throw new Error('no browser session');
        return browser.newBrowserCDPSession();
    }

    connectorTabs(): number {
        return this.browser.context.pages().filter((page) => page.url().includes('/connector.html'))
            .length;
    }

    /** The pages of a closed browser are gone, and so are their ports. */
    browserClosed(): void {
        for (const page of this.pages.splice(0))
            this.endPorts(this.ports.get(page)?.values() ?? []);
    }

    async reattach(): Promise<void> {
        const attach = this.surroundings.attach;
        if (!attach) throw new Error('this run cannot attach to a browser again');
        this.browser = await attach();
        await this.prepare();
    }

    private log(dir: LogEntry['dir'], data: unknown, port = 0): void {
        this.add({ at: this.clock.now(), port, dir, by: 'driver', data });
    }

    private add(entry: LogEntry): void {
        this.arrivals.set(entry, this.clock.now());
        this.entries.push(entry);
    }

    private record(page: Page, entry: LogEntry): void {
        const numbers = this.ports.get(page) ?? new Map<number, number>();
        this.ports.set(page, numbers);
        if (entry.dir === 'open') numbers.set(entry.port, ++this.opened);
        this.add({ ...entry, port: numbers.get(entry.port) ?? 0 });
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

    get page(): Page {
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
        for (const name of namesToHide(seen.names)) this.secrets.add(name);
        if (seen.text === this.lastText) return;
        this.lastText = seen.text;
        this.log(
            'page',
            seen.text.split('\n').filter((line) => line !== ''),
        );
    }

    /** A role names the button inside its phone's row; a number the nth visible button. */
    private async button(step: Step): Promise<Locator> {
        const selector = `[data-action="${step.action}"]:visible`;
        if (typeof step.row === 'string') {
            return (await this.device.row(step.row)).locator(selector).first();
        }
        return this.page.locator(selector).nth(step.row ?? 0);
    }

    private async click(step: Step): Promise<void> {
        const button = await this.button(step);
        await this.device.beforeClick(step, button);
        await button.click({ timeout: this.rehearsal ? 10_000 : undefined });
    }

    /** Waits for a message of the given type and direction on the given port or a later one. */
    private async waitMessage(dir: 'in' | 'out', step: Step): Promise<void> {
        const type = step.type ?? '';
        const port = step.port ?? 1;
        const key = `${dir} ${type} ${port}`;
        const at = await waitFor(
            () => {
                const from = this.cursors.get(key) ?? 0;
                const found = nextMessage(this.entries, from, { dir, type, port });
                return found < 0 ? null : found;
            },
            {
                what: `${type} message (${dir})`,
                clock: this.clock,
                timeout: step.timeout,
                every: 50,
            },
        );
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

    private pictureTarget(page: Page): PictureTarget {
        return {
            readNames: async () => (await page.evaluate(readShown)).names,
            hide: async (secrets) => {
                const restore = await page.evaluateHandle(hideTexts, secrets);
                return () => restore.evaluate((undo) => undo());
            },
            capture: (style) => page.screenshot({ fullPage: true, style }),
            isHidden: async (secrets, covered) => {
                const args = `${JSON.stringify(secrets)}, ${JSON.stringify(covered)}`;
                const call = `(${shownIsHidden.toString()})(${args})`;
                return (await page.evaluate(call)) === true;
            },
        };
    }

    /** Takes the picture without names, ids and codes, or takes none. */
    private async screenshot(step: Step): Promise<void> {
        const picture = await takePicture(this.pictureTarget(this.page), this.secrets);
        if (picture === null) throw new Error('the page kept writing names: no picture was taken');
        if (this.rehearsal) return;
        await writeFile(join(this.options.output, `${step.name}.png`), picture);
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
            const row = await this.device.row(step.row);
            connection = await row
                .locator('[data-action="disconnect"]')
                .getAttribute('data-handle');
        }
        this.handles.set(step.name ?? 'device', this.deviceHandle(connection));
    }

    private async debugConnect(step: Step): Promise<void> {
        const handle = this.handles.get(step.device ?? 'device');
        if (handle === undefined) throw new Error('no kept device of that name');
        const id = randomBytes(16).toString('hex');
        await this.device.keepPeer(id);
        this.madeUp = id;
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
            this.hintPlatform(step) === 'macos'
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
        const index = await this.device.rowIndex(step.row ?? 0);
        const peer = (stored as Stored | undefined)?.peers[index];
        if (peer === undefined) throw new Error('no stored phone in that row');
        const changed = withHint(stored as Stored, peer.installationId, hint);
        await page.evaluate(
            ([key, value]) => chrome.storage.local.set({ [key as string]: value }),
            [TRUST_KEY, changed] as const,
        );
        await page.close();
    }

    /** The form of address of the computer's platform, or with `other` of the other one. */
    private hintPlatform(step: Step): string {
        const own = this.devices?.platform ?? 'windows';
        if (step.shape === 'other') return own === 'windows' ? 'macos' : 'windows';
        return step.shape ?? own;
    }

    private async removeDebugPeer(step: Step): Promise<void> {
        const rows = this.page.locator('#phone-list li');
        const row = step.row === undefined ? rows.last() : await this.device.row(step.row);
        await row.locator('[data-action="ask_remove"]').click();
        await this.page.locator('[data-action="confirm_remove"]').click();
        await this.device.dropped(this.madeUp);
    }

    private readonly commands: Record<string, (step: Step) => Promise<unknown> | unknown> = {
        open: () => this.open(),
        newTab: () => this.open(),
        closeTab: () => this.closeTab(),
        click: (step) => this.click(step),
        event: (step) => this.waitMessage('in', step),
        posted: (step) => this.waitMessage('out', step),
        control: (step) => this.control(step),
        stopWorkers: () => this.stopWorkers(),
        screenshot: (step) => this.screenshot(step),
        pause: (step) => this.pause(step),
        mark: (step) => this.log('action', { action: step.text }),
        keepDevice: (step) => this.keepDevice(step),
        debugConnect: (step) => this.debugConnect(step),
        removeDebugPeer: (step) => this.removeDebugPeer(step),
        setHint: (step) => this.setHint(step),
    };

    async step(step: Step): Promise<void> {
        const command = this.commands[step.do] ?? this.device.commands()[step.do];
        if (command === undefined) throw new Error(`unknown command ${step.do}`);
        if (!this.options.tap && step.do === 'control') return;
        await command(step);
    }

    /** Does an opposite that needs the browser. */
    async opposite(step: Step): Promise<void> {
        if (step.do === 'pair') {
            await this.open();
            await this.device.commands().pair(step);
            return this.closeTab();
        }
        if (step.action === 'restoreStore') return this.device.restoreStore();
        if (step.action === 'dropPeer') return this.device.dropPeer(step.value ?? '');
        if (step.action === 'copyOff') {
            await this.open();
            await this.device.copyOff();
            return this.closeTab();
        }
        throw new Error(`no opposite "${step.action}"`);
    }

    /** How long each step took, for the record of a rehearsal. */
    readonly durations: { step: number; do: string; seconds: number }[] = [];

    async steps(steps: Step[]): Promise<void> {
        for (const [index, step] of steps.entries()) {
            this.current = index + 1;
            this.log('action', { step: index + 1, command: step.do });
            try {
                const began = this.clock.now();
                await this.step(step);
                const seconds = (this.clock.now() - began) / 1000;
                this.durations.push({ step: index + 1, do: step.do, seconds });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.log('action', { failed: index + 1, error: message });
                throw new Error(`step ${index + 1} (${step.do}): ${message}`);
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

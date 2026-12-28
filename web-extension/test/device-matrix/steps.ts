// The steps of a case in one browser. Raw messages stay in memory.

import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { CDPSession, Locator, Page } from 'playwright-core';

import type { Browser } from './browser.ts';
import type { Case, Step } from './case.ts';
import { DeviceSteps, type Devices } from './device-steps.ts';
import { MessageWaits } from './observed.ts';
import { realClock, waitFor, type Clock, type Stoppable } from './waits.ts';
import { Usage } from './load.ts';
import { readShown } from './page.ts';
import { namesToHide } from './picture.ts';
import { installTap, type LogEntry } from './tap.ts';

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
    /** The record of use that the phones and the computer write too. */
    usage?: Usage;
}

export type { Case, Step };

const OPPOSITES = new Set(['restoreStore', 'dropPeer', 'copyOff']);

export class Run {
    readonly entries: LogEntry[] = [];
    readonly secrets = new Set<string>();
    private readonly pages: Page[] = [];
    /** The page's own port numbers to the numbers of the log. */
    private readonly ports = new Map<Page, Map<number, number>>();
    private opened = 0;
    private lastText = '';
    private readonly waits = new MessageWaits();
    completed = false;
    private browser: Browser;
    private readonly options: Options;
    private readonly surroundings: Surroundings;
    /** What the case used; a rehearsal depends on it. */
    readonly usage: Usage;
    readonly device: DeviceSteps;
    /** When the driver got each entry, on its own clock. */
    private readonly arrivals = new WeakMap<LogEntry, number>();
    /** The steps of a rehearsal that read a state without judging it. */
    readonly unjudged: number[] = [];
    private current = 0;

    constructor(browser: Browser, options: Options, surroundings: Surroundings = {}) {
        this.browser = browser;
        this.options = options;
        this.surroundings = surroundings;
        this.usage = surroundings.usage ?? new Usage();
        this.device = new DeviceSteps(this);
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

    get output(): string {
        return this.options.output;
    }

    /** How many connector pages the run holds. */
    get openCount(): number {
        return this.pages.length;
    }

    /** The page's own number of a port of the log. */
    localPort(page: Page, port: number): number | undefined {
        return [...(this.ports.get(page) ?? [])].find(([, number]) => number === port)?.[0];
    }

    pageSession(): Promise<CDPSession> {
        return this.browser.context.newCDPSession(this.page);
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
        await waitFor(() => (this.waits.take(this.entries, { dir, type, port }) ? true : null), {
            what: `${type} message (${dir})`,
            clock: this.clock,
            timeout: step.timeout,
            every: 50,
        });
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

    private async pause(step: Step): Promise<void> {
        const lines = createInterface({ input: process.stdin, output: process.stdout });
        const { signal } = this.clock as Partial<Stoppable>;
        try {
            await lines.question(`${step.text ?? 'Act, then press Enter.'}\n`, { signal });
        } finally {
            lines.close();
        }
    }

    private readonly commands: Record<string, (step: Step) => Promise<unknown> | unknown> = {
        open: () => this.open(),
        newTab: () => this.open(),
        closeTab: () => this.closeTab(),
        click: (step) => this.click(step),
        event: (step) => this.waitMessage('in', step),
        posted: (step) => this.waitMessage('out', step),
        pause: (step) => this.pause(step),
        mark: (step) => this.log('action', { action: step.text }),
    };

    async step(step: Step): Promise<void> {
        const command = this.commands[step.do] ?? (await this.device.command(step.do));
        if (!this.options.tap && step.do === 'control') return;
        this.waits.before(step, this.entries.length);
        await command(step);
    }

    /** Does an opposite that needs the browser. */
    async opposite(step: Step): Promise<void> {
        if (step.do === 'pair') {
            await this.open();
            await (
                await this.device.command('pair')
            )(step);
            return this.closeTab();
        }
        if (!OPPOSITES.has(step.action ?? '')) throw new Error(`no opposite "${step.action}"`);
        await (
            await this.device.command(step.action ?? '')
        )(step);
    }

    /** How long each step took, for the record of a rehearsal. */
    readonly durations: { step: number; do: string; seconds: number }[] = [];

    async steps(steps: Step[]): Promise<void> {
        for (const [index, step] of steps.entries()) {
            this.current = index + 1;
            this.log('action', { step: index + 1, command: step.do });
            try {
                // Fails here when the run was stopped.
                await this.clock.sleep(0);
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

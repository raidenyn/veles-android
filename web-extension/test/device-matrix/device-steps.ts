// The steps of a case that act outside the page or wait for a state: phones, computer, codes,
// stored record and fixed waits.

import type { Locator, Page } from 'playwright-core';

import type { PhoneRole, Platform, Step } from './case.ts';
import type { Codes } from './codes.ts';
import type { ComputerControl } from './computer.ts';
import { Loader, STEP_MODULES, type ModulePath } from './load.ts';
import { forbidden, quietFrom, quietLeft } from './observed.ts';
import type { Phone, Undo } from './phone.ts';
import type { Run } from './steps.ts';
import { waitFor } from './waits.ts';

export interface Devices {
    platform: Platform;
    phone(role: PhoneRole): Phone;
    computer: ComputerControl;
    codes: Codes;
    undo: Undo;
}

export interface Peer {
    installationId: string;
    state: string;
    platformHint?: string;
}

export interface Stored {
    identity: { installationId: string };
    peers: Peer[];
}

/** A command of a step module; `button` is only for what comes before a click. */
export type Command = (step: Step, button?: Locator) => Promise<unknown>;

export interface Kept {
    /** The ids of the events that the phone held before the code was posted; null when unread. */
    before: Set<string> | null;
    event?: string;
}

interface StepModule {
    create(run: Run, device: DeviceSteps): Record<string, Command>;
}

export const TRUST_KEY = 'veles.trust.v1';
const ROLES_KEY = 'veles.matrix.roles';
const SAMPLE_EVERY = 200;

export const connected = (row: string): boolean =>
    row.split('\n').some((line) => line === 'Connected');

export class DeviceSteps {
    private readonly run: Run;
    private readonly loader: Loader;
    private readonly made = new Map<ModulePath, Record<string, Command>>();
    /** What one step module notes and another one reads. */
    readonly shared = { kept: new Map<string, Kept>() };

    constructor(run: Run) {
        this.run = run;
        this.loader = new Loader(run.usage);
    }

    get devices(): Devices {
        const devices = this.run.devices;
        if (!devices) throw new Error('this step needs the configuration of the devices');
        return devices;
    }

    phoneOf(step: Step): Phone {
        return this.devices.phone(step.phone ?? 'a');
    }

    // The stored record of the extension.

    /** Runs a function on a page of the extension, a temporary one when no connector is open. */
    async inExtension<T>(work: (page: Page) => Promise<T>): Promise<T> {
        const open = this.run.openPage();
        if (open) return work(open);
        const page = await this.run.newExtensionPage('options.html');
        try {
            return await work(page);
        } finally {
            await page.close();
        }
    }

    read(key: string): Promise<unknown> {
        return this.inExtension((page) =>
            page.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key),
        );
    }

    write(values: Record<string, unknown>): Promise<void> {
        return this.inExtension((page) =>
            page.evaluate((items) => chrome.storage.local.set(items), values),
        );
    }

    async stored(): Promise<Stored> {
        const stored = (await this.read(TRUST_KEY)) as Stored | undefined;
        if (!stored?.peers) throw new Error('no stored record of phones');
        return stored;
    }

    async roles(): Promise<Record<string, PhoneRole>> {
        return ((await this.read(ROLES_KEY)) ?? {}) as Record<string, PhoneRole>;
    }

    /** The place of a role in the list of the page, which is the order of the record. */
    async rowIndex(row: number | PhoneRole): Promise<number> {
        if (typeof row === 'number') return row;
        const roles = await this.roles();
        const index = (await this.stored()).peers.findIndex((p) => roles[p.installationId] === row);
        if (index < 0) throw new Error(`no phone with the role "${row}"`);
        return index;
    }

    async row(row: number | PhoneRole): Promise<Locator> {
        return this.run.page.locator('#phone-list li').nth(await this.rowIndex(row));
    }

    async peerOf(row: number | PhoneRole): Promise<Peer> {
        const peer = (await this.stored()).peers[await this.rowIndex(row)];
        if (!peer) throw new Error('no stored phone in that row');
        return peer;
    }

    // Waiting.

    /** Waits for a state; in a rehearsal a read that needs the skipped time is made once. */
    async until(step: Step, what: string, attempt: () => Promise<boolean>): Promise<void> {
        if (this.run.rehearsal && step.needsTime) {
            await attempt();
            this.run.notJudged();
            return;
        }
        await waitFor(async () => ((await attempt()) ? true : null), {
            what,
            clock: this.run.clock,
            timeout: step.timeout,
        });
    }

    rows(): Promise<string[]> {
        return this.run.page.locator('#phone-list li').allInnerTexts();
    }

    async phones(step: Step): Promise<void> {
        const wanted = step.row === undefined ? `${step.connected} connected phones` : 'the row';
        const index = step.row === undefined ? null : await this.rowIndex(step.row);
        await this.until(step, wanted, async () => {
            const rows = await this.rows();
            if (index !== null) return connected(rows[index] ?? '');
            return rows.filter(connected).length === step.connected;
        });
        this.run.note({ phones: step.connected ?? step.row });
    }

    async rowText(step: Step): Promise<void> {
        const index = await this.rowIndex(step.row ?? 0);
        await this.until(step, step.text ?? '', async () =>
            ((await this.rows())[index] ?? '').includes(step.text ?? ''),
        );
    }

    async text(step: Step): Promise<void> {
        await this.until(step, step.text ?? '', () =>
            this.run.page.evaluate(
                (text) => document.body.innerText.includes(text),
                step.text ?? '',
            ),
        );
    }

    // The computer.

    private async hosts(step: Step): Promise<void> {
        const computer = this.devices.computer;
        let count = 0;
        await this.until(step, `${step.value} hosts`, async () => {
            count = (await computer.run(step.action ?? 'hosts')) as number;
            return step.value === undefined || count === Number(step.value);
        });
        this.run.note({ hosts: count });
    }

    private async computer(step: Step): Promise<void> {
        const action = step.action ?? '';
        if (action === 'hosts' || action === 'replacedHosts') return this.hosts(step);
        const value =
            action === 'holdService'
                ? (await this.peerOf((step.value ?? 'a') as PhoneRole)).platformHint
                : step.value;
        await this.devices.computer.run(action, value ?? '');
        if (action === 'startBrowser') await this.run.reattach();
        if (action === 'closeBrowser') this.run.browserClosed();
        this.run.note({ computer: action });
    }

    // Fixed waits.

    private async delay(step: Step): Promise<void> {
        const own = (step.seconds ?? 0) * 1000;
        let wait = own;
        if (this.run.rehearsal) wait = 1000;
        else if (step.since) wait = this.left(step);
        await this.run.clock.sleep(wait);
        this.run.note({ delay: step.seconds, reason: step.reason });
    }

    private left(step: Step): number {
        return quietLeft(this.run.timed(), this.run.clock.now(), {
            seconds: step.seconds ?? 0,
            since: step.since ?? '',
        });
    }

    private async quiet(step: Step): Promise<void> {
        // A window from a mark or a `ready` covers what came since then, not only from now on.
        const from = step.since
            ? quietFrom(this.run.entries, step.since) + 1
            : this.run.entries.length;
        const length = this.run.rehearsal ? 1000 : (step.seconds ?? 0) * 1000;
        const end =
            this.run.clock.now() + (step.since && !this.run.rehearsal ? this.left(step) : length);
        for (;;) {
            const found = forbidden(this.run.entries, from, step.none ?? []);
            if (found) throw new Error(`a forbidden message came in a quiet window`);
            const rest = end - this.run.clock.now();
            if (rest <= 0) break;
            await this.run.clock.sleep(Math.min(SAMPLE_EVERY, rest));
        }
        this.run.note({ quiet: step.seconds, reason: step.reason });
    }

    /** The page removes a made-up peer some time after the click. */
    async dropped(id: string): Promise<void> {
        const devices = this.run.devices;
        if (!devices) return;
        await waitFor(
            async () => {
                const { peers } = await this.stored();
                return peers.some((peer) => peer.installationId === id) ? null : true;
            },
            { what: 'the removal of the made-up peer', clock: this.run.clock },
        );
        await devices.undo.done({ do: 'browser', action: 'dropPeer', value: id });
    }

    /** A module's commands, made once for the run; each call is noted as a use. */
    private async fromModule(name: string): Promise<Command> {
        const path = STEP_MODULES[name];
        if (path === undefined) throw new Error(`unknown command ${name}`);
        const module = await this.loader.module<StepModule>(path);
        const commands = this.made.get(path) ?? module.create(this.run, this);
        this.made.set(path, commands);
        return commands[name];
    }

    async command(name: string): Promise<Command> {
        const own: Record<string, Command> = {
            text: (step) => this.text(step),
            phone: (step) => this.phoneOf(step).run(step.action ?? '', step.value),
            computer: (step) => this.computer(step),
            phones: (step) => this.phones(step),
            rowText: (step) => this.rowText(step),
            delay: (step) => this.delay(step),
            quiet: (step) => this.quiet(step),
        };
        return Object.hasOwn(own, name) ? own[name] : this.fromModule(name);
    }

    /** Before a button that changes something: what puts it back. */
    async beforeClick(step: Step, button: Locator): Promise<void> {
        const devices = this.run.devices;
        if (!devices) return;
        if (step.action === 'set_automatic_copy') {
            await (
                await this.command('keepCopy')
            )(step, button);
        }
        if (step.action === 'ask_remove' && typeof step.row === 'string') {
            await devices.undo.add({ do: 'pair', phone: step.row });
        }
    }
}

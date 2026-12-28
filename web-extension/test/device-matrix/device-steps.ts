// The steps of a case that act outside the page or wait for a state: phones, computer, codes,
// stored record and fixed waits.

import { createHash } from 'node:crypto';
import type { Locator, Page } from 'playwright-core';

import { writeAutomaticCopy } from '../../src/delivery/copy-setting.ts';
import type { PhoneRole, Platform, StateField, Step } from './case.ts';
import { shows, type Codes } from './codes.ts';
import type { ComputerControl } from './computer.ts';
import type { Sample } from './locked.ts';
import {
    forbidden,
    openSession,
    pairedPeer,
    quietFrom,
    quietLeft,
    sessionChange,
} from './observed.ts';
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

interface Peer {
    installationId: string;
    state: string;
    platformHint?: string;
}

interface Stored {
    identity: { installationId: string };
    peers: Peer[];
}

const TRUST_KEY = 'veles.trust.v1';
const SAVED_KEY = 'veles.trust.saved';
const ROLES_KEY = 'veles.matrix.roles';
const BLOCKED = 'does not share codes while locked';
const SAMPLE_EVERY = 200;

const connected = (row: string): boolean => row.split('\n').some((line) => line === 'Connected');
const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
const browserStep = (action: string, value?: string): Step =>
    value === undefined ? { do: 'browser', action } : { do: 'browser', action, value };

interface Kept {
    /** The ids of the events that the phone held before the code was posted; null when unread. */
    before: Set<string> | null;
    event?: string;
}

const stateKey = (step: Step): string => `${step.phone ?? 'a'}/${step.name ?? 'last'}`;

type StateFields = Awaited<ReturnType<Phone['state']>>;

interface PhoneState {
    fields: StateFields;
    sessions: string[] | null;
}

export class DeviceSteps {
    private readonly run: Run;
    private readonly kept = new Map<string, Kept>();
    private readonly states = new Map<string, PhoneState>();
    private readonly addresses = new Map<string, string>();

    constructor(run: Run) {
        this.run = run;
    }

    private get devices(): Devices {
        const devices = this.run.devices;
        if (!devices) throw new Error('this step needs the configuration of the devices');
        return devices;
    }

    private phoneOf(step: Step): Phone {
        return this.devices.phone(step.phone ?? 'a');
    }

    // The stored record of the extension.

    /** Runs a function on a page of the extension, a temporary one when no connector is open. */
    private async inExtension<T>(work: (page: Page) => Promise<T>): Promise<T> {
        const open = this.run.openPage();
        if (open) return work(open);
        const page = await this.run.newExtensionPage('options.html');
        try {
            return await work(page);
        } finally {
            await page.close();
        }
    }

    private read(key: string): Promise<unknown> {
        return this.inExtension((page) =>
            page.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key),
        );
    }

    private write(values: Record<string, unknown>): Promise<void> {
        return this.inExtension((page) =>
            page.evaluate((items) => chrome.storage.local.set(items), values),
        );
    }

    private async stored(): Promise<Stored> {
        const stored = (await this.read(TRUST_KEY)) as Stored | undefined;
        if (!stored?.peers) throw new Error('no stored record of phones');
        return stored;
    }

    private async roles(): Promise<Record<string, PhoneRole>> {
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

    private async peerOf(row: number | PhoneRole): Promise<Peer> {
        const peer = (await this.stored()).peers[await this.rowIndex(row)];
        if (!peer) throw new Error('no stored phone in that row');
        return peer;
    }

    // Waiting.

    /** Waits for a state; in a rehearsal a read that needs the skipped time is made once. */
    private async until(step: Step, what: string, attempt: () => Promise<boolean>): Promise<void> {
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

    private rows(): Promise<string[]> {
        return this.run.page.locator('#phone-list li').allInnerTexts();
    }

    private async phones(step: Step): Promise<void> {
        const wanted = step.row === undefined ? `${step.connected} connected phones` : 'the row';
        const index = step.row === undefined ? null : await this.rowIndex(step.row);
        await this.until(step, wanted, async () => {
            const rows = await this.rows();
            if (index !== null) return connected(rows[index] ?? '');
            return rows.filter(connected).length === step.connected;
        });
        this.run.note({ phones: step.connected ?? step.row });
    }

    private async rowText(step: Step): Promise<void> {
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

    // Codes.

    private codeList(): Promise<string> {
        return this.run.page.locator('#code-list').innerText();
    }

    private async shown(step: Step): Promise<boolean> {
        const code = this.devices.codes.get(step.name ?? 'last');
        return shows(await this.codeList(), code);
    }

    private async eventIds(phone: Phone): Promise<Set<string> | null> {
        const times = await phone.events().catch(() => null);
        return times && new Set(times.events.map((event) => event.id));
    }

    private async code(step: Step): Promise<void> {
        const name = step.name ?? 'last';
        const phone = this.phoneOf(step);
        this.kept.set(name, { before: await this.eventIds(phone) });
        await phone.post(this.devices.codes.make(name));
        if (step.wait === false) return this.run.note({ code: name });
        await this.until(step, `the code "${name}" on the page`, () => this.shown(step));
        this.run.note({ code: name, state: 'shown' });
    }

    private async codeShown(step: Step): Promise<void> {
        const name = step.name ?? 'last';
        await this.until(step, `the code "${name}" on the page`, () => this.shown(step));
        this.run.note({ code: name, state: 'shown' });
    }

    private async codeAbsent(step: Step): Promise<void> {
        const name = step.name ?? 'last';
        const shown = await this.shown(step);
        if (this.run.rehearsal && step.needsTime) return this.run.notJudged();
        if (shown) throw new Error(`the page shows the code "${name}"`);
        this.run.note({ code: name, state: 'absent' });
    }

    private async copyCode(step: Step): Promise<void> {
        const code = this.devices.codes.get(step.name ?? 'last');
        const cards = await this.run.page.locator('#code-list li').all();
        const texts = await Promise.all(cards.map((card) => card.innerText()));
        const index = texts.findIndex((text) => shows(text, code));
        if (index < 0) throw new Error(`no card of the code "${step.name ?? 'last'}"`);
        if (step.fail) {
            await this.run.page.evaluate(() => {
                const refuse = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
                navigator.clipboard.writeText = refuse;
                document.execCommand = () => false;
            });
        }
        await cards[index].locator('[data-action="copy_code"]').click();
    }

    private async clipboard(step: Step): Promise<void> {
        const code = this.devices.codes.get(step.name ?? 'last');
        const wanted = step.holds ?? true;
        await this.until(
            step,
            `the clipboard ${wanted ? 'with' : 'without'} the code`,
            async () => {
                return (await this.devices.computer.clipboardHolds(code.digits)) === wanted;
            },
        );
    }

    // The locked case.

    private async sample(step: Step): Promise<void> {
        const times = await this.phoneOf(step).events();
        const name = step.name ?? 'last';
        const kept = this.kept.get(name);
        if (kept?.before === null) throw new Error(`the codes before "${name}" are not known`);
        if (kept) kept.event ??= times.events.find((e) => !kept.before?.has(e.id))?.id;
        const event = times.events.find((e) => e.id === kept?.event);
        const rows = await this.rows();
        const sample: Sample = {
            sample: step.text ?? '',
            at: times.at,
            unlocked: times.unlocked,
            pull: step.pull === true,
            event: event ? { received: event.received, expires: event.expires } : null,
            onPhone: event !== undefined,
            shown: kept !== undefined && (await this.shown(step)),
            blocked: (await this.run.page.innerText('body')).includes(BLOCKED),
            connected: connected(rows[await this.rowIndex(step.phone ?? 'a')] ?? ''),
        };
        this.run.note({ sample });
        if (this.run.rehearsal && step.needsTime) this.run.notJudged();
    }

    // Pairing and the state of a phone.

    private async pair(step: Step): Promise<void> {
        const role = step.phone ?? 'a';
        const before = await this.stored().catch(() => null);
        if (before) await this.phoneOf(step).forget(before.identity.installationId);
        const code = await this.phoneOf(step).pairingCode();
        const page = this.run.page;
        const close = page.locator('[data-action="close_pairing"]:visible');
        if ((await close.count()) > 0) await close.first().click();
        await page.locator('[data-action="open_pairing"]:visible').click();
        await page.locator('[data-action="connect"]:visible').first().click({ timeout: 60_000 });
        this.run.secrets.add(code);
        await page.locator('input:visible').first().fill(code);
        await page.getByRole('button', { name: 'Pair', exact: true }).first().click();
        let added: string | undefined;
        await this.until(step, 'the paired phone', async () => {
            const stored = await this.stored().catch(() => ({ peers: [] }));
            added = pairedPeer(before?.peers ?? [], stored.peers);
            return added !== undefined;
        });
        await this.write({ [ROLES_KEY]: { ...(await this.roles()), [added as string]: role } });
        await this.devices.undo.done({ do: 'pair', phone: role });
    }

    /** The sessions of the codes that the phone's link holds; null without a link. */
    private async sessions(role: PhoneRole): Promise<string[] | null> {
        const row = await this.row(role);
        // The page keeps the button and hides it; without a link its handle is empty.
        const button = row.locator('[data-action="disconnect"]');
        const handle = await button.first().getAttribute('data-handle');
        if (!handle) return null;
        const joined = await openSession(
            this.run.page.evaluate(async (connection) => {
                const events = await globalThis.velesDebug?.pullAll(connection ?? undefined);
                return (events ?? []).map((e) => Array.from(e.sessionIdPrefix).join('.')).join();
            }, handle),
        );
        if (joined === null) return null;
        return joined === '' ? [] : joined.split(',').map(hash);
    }

    private async stateOf(step: Step): Promise<PhoneState> {
        const fields = await this.phoneOf(step).state();
        return { fields, sessions: await this.sessions(step.phone ?? 'a') };
    }

    private async phoneState(step: Step): Promise<void> {
        this.states.set(stateKey(step), await this.stateOf(step));
    }

    private async expectState(step: Step): Promise<void> {
        const before = this.states.get(stateKey(step));
        const now = await this.stateOf(step);
        const change = sessionChange(before?.sessions ?? null, now.sessions);
        const holds = (field: StateField, wanted: 'same' | 'other'): boolean => {
            if (field === 'session') return change === wanted;
            const [old, current] = [before?.fields[field] ?? null, now.fields[field]];
            if (old === null || current === null) return false;
            return (current === old) === (wanted === 'same');
        };
        const failed = (fields: StateField[] | undefined, wanted: 'same' | 'other') =>
            (fields ?? [])
                .filter((field) => !holds(field, wanted))
                .map((field) => `${field} is not ${wanted}`);
        const wrong = [...failed(step.same, 'same'), ...failed(step.other, 'other')];
        if (wrong.length > 0) throw new Error(wrong.join(', '));
        this.run.note({ state: step.name ?? 'last', as: 'expected' });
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

    // The browser.

    /** Changes the record after keeping a copy of it in the test profile. */
    private async damage(change: (stored: Stored) => unknown): Promise<void> {
        const stored = await this.stored();
        await this.devices.undo.add(browserStep('restoreStore'));
        if ((await this.read(SAVED_KEY)) === undefined) await this.write({ [SAVED_KEY]: stored });
        await this.write({ [TRUST_KEY]: change(stored) });
    }

    private async shareHint(): Promise<void> {
        await this.damage((stored) => {
            const [first, second] = stored.peers;
            if (!second?.platformHint) throw new Error('the second phone has no saved address');
            return { ...stored, peers: [{ ...first, platformHint: second.platformHint }, second] };
        });
    }

    async restoreStore(): Promise<void> {
        const saved = await this.read(SAVED_KEY);
        if (saved === undefined) return;
        await this.write({ [TRUST_KEY]: saved });
        await this.inExtension((page) =>
            page.evaluate((key) => chrome.storage.local.remove(key), SAVED_KEY),
        );
    }

    async dropPeer(id: string): Promise<void> {
        const stored = await this.stored();
        const peers = stored.peers.filter((peer) => peer.installationId !== id);
        if (peers.length !== stored.peers.length) {
            await this.write({ [TRUST_KEY]: { ...stored, peers } });
        }
    }

    /** Writes the setting itself: the button of a page that still loads it looks like "off". */
    copyOff(): Promise<void> {
        return writeAutomaticCopy({ set: (items) => this.write(items) }, false);
    }

    private async toolbar(step: Step): Promise<void> {
        const session = await this.run.browserSession();
        const { targetInfos } = await session.send('Target.getTargets', {
            filter: [{ type: 'tab', exclude: false }],
        });
        const id = this.run.extensionId;
        const tab = targetInfos.find((t) => t.url.includes(id)) ?? targetInfos[0];
        for (let n = 0; n < (step.count ?? 1); n += 1) {
            // Not in the typed commands of playwright-core.
            const send = session.send.bind(session) as unknown as (
                method: string,
                params: object,
            ) => Promise<unknown>;
            await send('Extensions.triggerAction', { id, targetId: tab.targetId });
        }
        await session.detach();
    }

    private async tabs(step: Step): Promise<void> {
        await this.until(step, `${step.count ?? 1} connector tabs`, async () => {
            return this.run.connectorTabs() === (step.count ?? 1);
        });
    }

    private async address(step: Step): Promise<void> {
        const peer = await this.peerOf(step.row ?? 0);
        this.addresses.set(step.name ?? 'last', hash(peer.platformHint ?? ''));
    }

    private async expectAddress(step: Step): Promise<void> {
        const name = step.name ?? 'last';
        const peer = await this.peerOf(step.row ?? 0);
        const same = hash(peer.platformHint ?? '') === this.addresses.get(name);
        this.run.note({ address: name, state: same ? 'same' : 'other' });
        if (same !== (step.holds ?? true)) {
            throw new Error(`the address "${name}" is ${same ? 'the same' : 'another'}`);
        }
    }

    /** A made-up peer for `debugConnect` is taken off again, whatever the case does. */
    async keepPeer(id: string): Promise<void> {
        await this.run.devices?.undo.add(browserStep('dropPeer', id));
    }

    /** The page removes a peer some time after the click. */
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
        await devices.undo.done(browserStep('dropPeer', id));
    }

    /** Before a button that changes something: what puts it back. */
    async beforeClick(step: Step, button: Locator): Promise<void> {
        const devices = this.run.devices;
        if (!devices) return;
        if (step.action === 'set_automatic_copy') {
            if ((await button.getAttribute('data-handle')) === 'on') {
                await devices.undo.add(browserStep('copyOff'));
            }
        }
        if (step.action === 'ask_remove' && typeof step.row === 'string') {
            await devices.undo.add({ do: 'pair', phone: step.row });
        }
    }

    commands(): Record<string, (step: Step) => Promise<unknown>> {
        return {
            text: (step) => this.text(step),
            phone: (step) => this.phoneOf(step).run(step.action ?? '', step.value),
            computer: (step) => this.computer(step),
            phones: (step) => this.phones(step),
            rowText: (step) => this.rowText(step),
            code: (step) => this.code(step),
            codeShown: (step) => this.codeShown(step),
            codeAbsent: (step) => this.codeAbsent(step),
            copyCode: (step) => this.copyCode(step),
            clipboard: (step) => this.clipboard(step),
            pair: (step) => this.pair(step),
            phoneState: (step) => this.phoneState(step),
            expectState: (step) => this.expectState(step),
            sample: (step) => this.sample(step),
            delay: (step) => this.delay(step),
            quiet: (step) => this.quiet(step),
            damageStore: () => this.damage(() => ({ damaged: 'by the case' })),
            shareHint: () => this.shareHint(),
            toolbar: (step) => this.toolbar(step),
            tabs: (step) => this.tabs(step),
            address: (step) => this.address(step),
            expectAddress: (step) => this.expectAddress(step),
        };
    }
}

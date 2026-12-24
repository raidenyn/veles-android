import { afterEach, describe, expect, it, vi } from 'vitest';

import { DocumentConnectorView, purgeOnVisible } from '../../src/connector';

import type { OtpHistory } from '../../src/delivery/history';
import type { ApplicationHandler } from '../../src/session/engine';
import { RecordType } from '../../src/session/wire';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    connectedEvent,
    disconnectedEvent,
} from '../connector/fixtures';
import {
    ackDisconnect,
    ackSend,
    answerHandshake,
    answerPull,
    createAppFixture,
    deferred,
    emitRecord,
    flush,
    manualConnect,
    nextSend,
    startApp,
    type AppFixture,
    type AppFixtureOptions,
    type PhoneSide,
} from '../connector/session-harness';

const CODE = '424242';
const MERCHANT = 'Zebra Shop';
const LIFETIME_SECONDS = 600;

function hexBytes(text: string): number[] {
    return (text.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
}

function ascii(text: string): number[] {
    return [...new TextEncoder().encode(text)];
}

function eventBytes(phoneId: string, n: number, merchant = MERCHANT): number[] {
    return [
        ...hexBytes(phoneId),
        ...new Array<number>(15).fill(0),
        n,
        ...new Array<number>(8).fill(0),
        0,
        0,
        (LIFETIME_SECONDS >> 8) & 0xff,
        LIFETIME_SECONDS & 0xff,
        0,
        CODE.length,
        ...ascii(CODE),
        0,
        merchant.length,
        ...ascii(merchant),
        ...new Array<number>(8).fill(0),
        0,
        ...ascii('THB'),
    ];
}

/** A `pull_events` body with the events numbered [numbers]; a string renames the merchant. */
function events(phoneId: string, ...numbers: (number | string)[]): Uint8Array {
    const merchant = numbers.find((each) => typeof each === 'string') ?? MERCHANT;
    const ids = numbers.filter((each) => typeof each === 'number');
    return Uint8Array.from([ids.length, ...ids.flatMap((n) => eventBytes(phoneId, n, merchant))]);
}

function history(fixture: AppFixture): OtpHistory {
    return (fixture.app as unknown as { history: OtpHistory }).history;
}

function phones(fixture: AppFixture): string[] {
    return history(fixture)
        .entries()
        .map((event) => event.phoneInstallationId);
}

function failureCode(fixture: AppFixture): string | null {
    const failure = (fixture.app as unknown as { failure: { code: string } | null }).failure;
    return failure?.code ?? null;
}

function postedSince(fixture: AppFixture, from: number): string[] {
    return fixture
        .currentPort()
        .posted.slice(from)
        .map((message) => (message as { type: string }).type);
}

async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture(options);
    await startApp(fixture);
    return fixture;
}

/** Connects one phone and leaves its opening pull unanswered. */
async function open(
    fixture: AppFixture,
    options: { second?: boolean; hint?: string } = {},
): Promise<PhoneSide> {
    const second = options.second === true;
    const phone = second ? fixture.extra[0].phone : fixture.phone;
    const connection = await manualConnect(fixture, {
        peerId: second ? fixture.extra[0].peerId : fixture.peerId,
        deviceHandle: second ? HANDLE_DEVICE_2 : HANDLE_DEVICE,
        connectionHandle: second ? HANDLE_CONNECTION_2 : HANDLE_CONNECTION,
        ...(options.hint === undefined ? {} : { hint: options.hint }),
    });
    const side = await answerHandshake(fixture, {
        phone,
        connectionHandle: connection.connectionHandle,
    });
    await connection.action;
    await flush();
    return side;
}

/** Takes and acknowledges the client's next `event_ack`. */
async function takeAck(fixture: AppFixture, side: PhoneSide, sequence: bigint): Promise<void> {
    const send = await nextSend(fixture.currentPort());
    const opened = await side.openClientRecord(send.bytes, sequence);
    expect(opened.type).toBe(RecordType.EVENT_ACK);
    await ackSend(fixture.currentPort(), send);
    await flush();
}

async function lose(fixture: AppFixture, handle = HANDLE_CONNECTION): Promise<void> {
    await fixture
        .currentPort()
        .emit(disconnectedEvent({ request_id: undefined, connection_handle: handle }));
    await flush();
}

/** Answers the automatic reconnect of the first phone, on a new connection handle. */
async function reconnect(fixture: AppFixture): Promise<PhoneSide> {
    fixture.clock.advance(1_000);
    await flush();
    const posted = await fixture.currentPort().nextPosted();
    expect(posted.type).toBe('connect');
    await fixture.currentPort().emit(
        connectedEvent({
            request_id: posted.request_id as string,
            connection_handle: HANDLE_CONNECTION_2,
            platform_hint: HINT,
        }),
    );
    const side = await answerHandshake(fixture, {
        phone: fixture.phone,
        connectionHandle: HANDLE_CONNECTION_2,
    });
    await flush();
    return side;
}

const HINT = 'winrt:phone-a';

/** No reconnect, neither now nor after the reconnect policy's longest delay. */
async function expectNoRecovery(fixture: AppFixture, from: number): Promise<void> {
    fixture.clock.advance(60_000);
    await flush();
    expect(postedSince(fixture, from)).not.toContain('connect');
    expect(postedSince(fixture, from)).not.toContain('start_scan');
}

/** The few DOM members the connector's view touches, with no HTML parser at all. */
class FakeElement {
    readonly dataset: Record<string, string> = {};
    children: FakeElement[] = [];
    textContent = '';
    hidden = false;
    disabled = false;

    constructor(readonly tagName: string) {}

    append(...nodes: FakeElement[]): void {
        this.children.push(...nodes);
    }

    replaceChildren(...nodes: FakeElement[]): void {
        this.children = nodes;
    }

    setAttribute(name: string, value: string): void {
        this.dataset[name] = value;
    }

    closest(): FakeElement {
        return this;
    }

    querySelectorAll(): FakeElement[] {
        return [];
    }

    focus(): void {
        this.dataset.focused = 'true';
    }

    querySelector(): null {
        return null;
    }

    all(): FakeElement[] {
        return [this, ...this.children.flatMap((child) => child.all())];
    }
}

class FakeDocument {
    readonly created: string[] = [];
    readonly elements = new Map<string, FakeElement>();
    readonly listeners = new Map<string, (event: unknown) => void>();
    activeElement: FakeElement | null = null;
    hidden = false;

    getElementById(id: string): FakeElement {
        const element = this.elements.get(id) ?? new FakeElement('div');
        this.elements.set(id, element);
        return element;
    }

    createElement(tagName: string): FakeElement {
        this.created.push(tagName);
        return new FakeElement(tagName);
    }

    addEventListener(name: string, listener: (event: unknown) => void): void {
        this.listeners.set(name, listener);
    }

    removeEventListener(name: string): void {
        this.listeners.delete(name);
    }

    texts(id: string): string[] {
        return this.getElementById(id)
            .all()
            .map((element) => element.textContent)
            .filter((text) => text !== '');
    }
}

function page(): { document: FakeDocument; view: DocumentConnectorView } {
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLButtonElement', FakeElement);
    const document = new FakeDocument();
    return { document, view: new DocumentConnectorView(document as unknown as Document) };
}

describe('connector page', () => {
    afterEach(() => vi.unstubAllGlobals());

    async function pulled(merchant = MERCHANT) {
        const fixture = await started();
        const side = await open(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1, merchant) });
        await takeAck(fixture, side, 2n);
        return { fixture, side };
    }

    it('shows a merchant as text, never as markup', async () => {
        const { fixture } = await pulled('<b>x</b>');
        const { document, view } = page();

        view.render(fixture.view.last);

        expect(document.texts('recent-codes')).toEqual([`${CODE} · <b>x</b> · 0 THB`]);
        expect(document.created).not.toContain('b');
        expect(document.texts('connection-list')).toContain('Received 1 recent code.');
    });

    it('asks once when Refresh codes is pressed', async () => {
        const { fixture, side } = await pulled();
        const { document, view } = page();
        view.onAction((action) => void fixture.app.handleAction(action));
        view.render(fixture.view.last);
        const button = document
            .getElementById('connection-list')
            .all()
            .find((element) => element.textContent === 'Refresh codes');
        const before = fixture.currentPort().posted.length;

        document.listeners.get('click')?.({ target: button });
        await flush();

        expect(postedSince(fixture, before)).toEqual(['send']);
        await answerPull(fixture, side, { clientSequence: 3n, sequence: 2n });
        expect(fixture.view.last.connections[0]?.pullText).toBe('No recent codes on this phone.');
    });

    it('empties the list when the lifetime passes', async () => {
        const { fixture } = await pulled();
        const { document, view } = page();

        fixture.clock.advance(LIFETIME_SECONDS * 1_000);
        view.render(fixture.view.last);

        expect(document.texts('recent-codes')).toEqual(['No recent codes.']);
    });

    it('empties the list when the page becomes visible after a delayed timer', async () => {
        const { fixture } = await pulled();
        const { document, view } = page();
        const stop = purgeOnVisible(document as unknown as Document, fixture.app);
        // Time passes with no timer running, as on a sleeping computer.
        fixture.clock.value += LIFETIME_SECONDS * 1_000;

        document.listeners.get('visibilitychange')?.({});
        view.render(fixture.view.last);

        expect(document.texts('recent-codes')).toEqual(['No recent codes.']);
        stop();
        expect(document.listeners.has('visibilitychange')).toBe(false);
    });
});

describe('connector pull', () => {
    it('connect pulls', async () => {
        const fixture = await started();
        const side = await open(fixture);

        await answerPull(fixture, side, { body: events(fixture.peerId, 1, 2) });
        await takeAck(fixture, side, 2n);
        await takeAck(fixture, side, 3n);

        expect(phones(fixture)).toEqual([fixture.peerId, fixture.peerId]);
    });

    it('reconnect pulls again', async () => {
        const fixture = await started({ hint: HINT });
        await open(fixture, { hint: HINT });
        // The request is posted; the link is lost before any answer.
        await ackSend(fixture.currentPort(), await nextSend(fixture.currentPort()));
        await lose(fixture);

        const side = await reconnect(fixture);
        await answerPull(fixture, side, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: events(fixture.peerId, 1),
        });

        expect(phones(fixture)).toEqual([fixture.peerId]);
    });

    it('lost acknowledgements', async () => {
        const fixture = await started({ hint: HINT });
        const first = await open(fixture, { hint: HINT });
        await answerPull(fixture, first, { body: events(fixture.peerId, 1) });
        await nextSend(fixture.currentPort());
        const expiry = history(fixture).entries()[0];
        await lose(fixture);

        const side = await reconnect(fixture);
        await answerPull(fixture, side, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: events(fixture.peerId, 1),
        });

        expect(phones(fixture)).toEqual([fixture.peerId]);
        expect(history(fixture).entries()[0].eventId).toBe(expiry.eventId);
        // The first pull's lifetime still counts.
        fixture.clock.advance(LIFETIME_SECONDS * 1_000 - 1_000);
        expect(history(fixture).entries()).toEqual([]);
    });

    it('malformed answer is isolated', async () => {
        const fixture = await started({ extraPhones: 1 });
        const a = await open(fixture);
        await answerPull(fixture, a);
        const b = await open(fixture, { second: true });
        const before = fixture.currentPort().posted.length;

        await answerPull(fixture, b, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: Uint8Array.of(5),
        });
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION_2);
        await flush();

        expect(failureCode(fixture)).toBe('pull_failed');
        expect(
            fixture.app.sessions?.authenticatedSessions().map((session) => session.handle),
        ).toEqual([HANDLE_CONNECTION]);
        await expectNoRecovery(fixture, before);

        const refresh = fixture.app.pullRecent(HANDLE_CONNECTION);
        await answerPull(fixture, a, {
            clientSequence: 2n,
            sequence: 2n,
            body: events(fixture.peerId, 1),
        });
        await expect(refresh).resolves.toMatchObject({ kind: 'events' });
    });

    it('refused pull does not loop', async () => {
        const fixture = await started({ hint: HINT });
        const side = await open(fixture, { hint: HINT });
        const before = fixture.currentPort().posted.length;

        await answerPull(fixture, side, {
            type: RecordType.APP_ERROR,
            body: Uint8Array.of(1, 0, 0),
        });

        expect(failureCode(fixture)).toBe('pull_failed');
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await expectNoRecovery(fixture, before);
    });

    it('no answer does not loop', async () => {
        const fixture = await started({ hint: HINT });
        await open(fixture, { hint: HINT });
        await ackSend(fixture.currentPort(), await nextSend(fixture.currentPort()));
        const before = fixture.currentPort().posted.length;

        fixture.clock.advance(10_000);
        await flush();

        expect(failureCode(fixture)).toBe('pull_failed');
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await expectNoRecovery(fixture, before);
    });

    it('removal waits for the pull', async () => {
        const fixture = await started();
        const side = await open(fixture);
        const before = fixture.currentPort().posted.length;

        const removal = fixture.app.removePeer(fixture.peerId);
        await flush();
        expect(postedSince(fixture, before)).toEqual([]);
        await answerPull(fixture, side);

        const request = await nextSend(fixture.currentPort());
        expect((await side.openClientRecord(request.bytes, 2n)).type).toBe(
            RecordType.REMOVAL_REQUEST,
        );
        await ackSend(fixture.currentPort(), request);
        await emitRecord(
            fixture.currentPort(),
            HANDLE_CONNECTION,
            await side.applicationFrame(RecordType.REMOVAL_RESPONSE, 2n),
        );
        await expect(removal).resolves.toBe('removed');
    });

    it('refresh during removal', async () => {
        const fixture = await started();
        const side = await open(fixture);
        await answerPull(fixture, side);

        const removal = fixture.app.removePeer(fixture.peerId);
        await expect(fixture.app.pullRecent(HANDLE_CONNECTION)).rejects.toThrow(
            'pull: no full session',
        );
        const request = await nextSend(fixture.currentPort());
        expect((await side.openClientRecord(request.bytes, 2n)).type).toBe(
            RecordType.REMOVAL_REQUEST,
        );
        await ackSend(fixture.currentPort(), request);
        await emitRecord(
            fixture.currentPort(),
            HANDLE_CONNECTION,
            await side.applicationFrame(RecordType.REMOVAL_RESPONSE, 2n),
        );
        await expect(removal).resolves.toBe('removed');
    });

    it.each(['revocation', 'mutual removal'])('%s removes only that phone', async (how) => {
        const fixture = await started({ extraPhones: 1 });
        const a = await open(fixture);
        await answerPull(fixture, a, { body: events(fixture.peerId, 1) });
        await takeAck(fixture, a, 2n);
        const other = fixture.extra[0].peerId;
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: events(other, 2),
        });
        await takeAck(fixture, b, 2n);
        expect(phones(fixture).sort()).toEqual([fixture.peerId, other].sort());

        if (how === 'revocation') {
            await fixture.app.revokePeer(fixture.peerId);
        } else {
            const removal = fixture.app.removePeer(fixture.peerId);
            const request = await nextSend(fixture.currentPort());
            await ackSend(fixture.currentPort(), request);
            await emitRecord(
                fixture.currentPort(),
                HANDLE_CONNECTION,
                await a.applicationFrame(RecordType.REMOVAL_RESPONSE, 2n),
            );
            await expect(removal).resolves.toBe('removed');
        }
        await flush();

        expect(phones(fixture)).toEqual([other]);
    });

    it('revoke during the answer', async () => {
        const step = deferred();
        const hold: ApplicationHandler = {
            handles: (type) => type === RecordType.PULL_EVENTS,
            handle: () => step.promise,
        };
        const fixture = await started({ handler: hold });
        const side = await open(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1) });

        const revocation = fixture.app.revokePeer(fixture.peerId);
        await flush();
        step.resolve();
        await revocation;
        await flush();

        expect(phones(fixture)).toEqual([]);
    });

    it.each([
        ['reset', (fixture: AppFixture) => fixture.app.resetTrust()],
        ['store failure', (fixture: AppFixture) => fixture.app.failClosed()],
        ['host exit', (fixture: AppFixture) => fixture.currentPort().disconnect('host exited')],
        ['user close', (fixture: AppFixture) => fixture.controller.close('user')],
        ['retry', (fixture: AppFixture) => void fixture.app.handleAction({ type: 'retry' })],
        ['dispose', (fixture: AppFixture) => fixture.app.dispose()],
    ])('clear all: %s', async (_name, clear) => {
        const fixture = await started();
        const side = await open(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1) });
        await takeAck(fixture, side, 2n);
        expect(phones(fixture)).toHaveLength(1);

        await clear(fixture);
        await flush();

        expect(phones(fixture)).toEqual([]);
    });

    it('disconnect keeps events', async () => {
        const fixture = await started();
        const side = await open(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1) });
        await takeAck(fixture, side, 2n);

        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await disconnect;
        await flush();

        expect(phones(fixture)).toHaveLength(1);
        fixture.clock.advance(LIFETIME_SECONDS * 1_000);
        expect(phones(fixture)).toEqual([]);
    });

    it('diagnostics hold no code or merchant', async () => {
        const fixture = await started();
        const side = await open(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1) });
        await takeAck(fixture, side, 2n);

        const ring = JSON.stringify(fixture.controller.snapshot().diagnostics);
        expect(ring.length).toBeGreaterThan(2);
        expect(ring).not.toContain(CODE);
        expect(ring).not.toContain(MERCHANT);
    });
});

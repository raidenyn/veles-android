import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { synthesizePullFailed, type ConnectorFailure } from '../../src/connector/errors';
import type { WireEvent } from '../../src/connector/protocol';
import type { ConnectorSnapshot } from '../../src/connector/state';
import {
    buildViewModel,
    formatAmount,
    guidanceFor,
    type PullSessionView,
    type ReadySummary,
} from '../../src/connector/view-model';
import type { PullState } from '../../src/delivery/pull';

const READY: ReadySummary = {
    apiVersion: 1,
    bridgeVersion: 'veles-bridge-1.0.0',
    platform: 'windows',
    capabilities: ['veles_record_v1'],
};

const MAC_READY: ReadySummary = { ...READY, platform: 'macos' };

function snapshot(overrides: Partial<ConnectorSnapshot> = {}): ConnectorSnapshot {
    return {
        scans: [],
        devices: [],
        connections: [],
        diagnostics: [],
        ...overrides,
    };
}

function localFailure(
    code: ConnectorFailure['code'],
    stage = code,
    recoverability: ConnectorFailure['recoverability'] = 'fatal',
): ConnectorFailure {
    return { type: 'error', code, stage, recoverability, synthesized: true };
}

type WireError = Extract<WireEvent, { type: 'error' }>;

function wireFailure(
    code: WireError['code'],
    stage: string,
    recoverability: WireError['recoverability'] = 'retryable',
): WireError {
    return {
        type: 'error',
        envelope_version: 1,
        api_version: 1,
        code,
        stage,
        recoverability,
    };
}

describe('startup and host guidance', () => {
    it('shows install guidance and no BLE controls for a missing host', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'failed',
            failure: localFailure('missing_host'),
            system: 'windows',
        });
        expect(view.guidance).toMatchObject({
            kind: 'missing_host',
            actionLabel: 'Retry',
            bleControlsEnabled: false,
        });
        expect(view.guidance?.message).toContain('Veles Native Bridge package');
        expect(view.controls.search.enabled).toBe(false);
        expect(view.controls.ble).toBe(false);
        expect(view.controls.reconnect).toMatchObject({ enabled: true, label: 'Retry' });
        expect(view.devices).toEqual([]);
    });

    it('shows host/extension update guidance and disabled BLE controls for an incompatible API', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'failed',
            failure: localFailure('incompatible_api'),
        });
        expect(view.guidance).toMatchObject({
            kind: 'incompatible_api',
            actionLabel: 'Retry',
            bleControlsEnabled: false,
        });
        expect(view.guidance?.message).toMatch(/update/i);
        expect(view.controls.search.enabled).toBe(false);
        expect(view.controls.stopScan.enabled).toBe(false);
        expect(view.controls.ble).toBe(false);
    });

    it('shows the selected bridge version and API only after ready', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: READY,
        });
        expect(view.host).toMatchObject({
            state: 'ready',
            platform: 'windows',
            bridgeVersion: 'veles-bridge-1.0.0',
            apiVersion: 1,
        });
        expect(view.statusText).toBe('Connector ready.');
        expect(view.controls.search.enabled).toBe(true);
        expect(view.error).toBeNull();
    });
});

describe('macOS permission guidance', () => {
    it('retains permission guidance on the same Mac across a later generic failure', () => {
        const denied = guidanceFor(wireFailure('scan_failed', 'access_denied'), {
            platform: 'macos',
        });
        expect(denied).toMatchObject({ kind: 'macos_permission', actionLabel: 'Retry' });
        expect(denied?.message).toContain('System Settings');

        const sticky = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: MAC_READY,
            failure: wireFailure('connect_failed', 'phone_unavailable'),
            macPermissionDenied: true,
        });
        expect(sticky.guidance?.kind).toBe('macos_permission');
        expect(sticky.controls.search.enabled).toBe(true);
        expect(sticky.controls.ble).toBe(true);
    });

    it('clears permission guidance on a non-Mac platform and after success', () => {
        const windowsDenial = guidanceFor(wireFailure('scan_failed', 'access_denied'), {
            platform: 'windows',
        });
        expect(windowsDenial?.kind).not.toBe('macos_permission');

        const windows = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: READY,
            failure: wireFailure('scan_failed', 'access_denied'),
            macPermissionDenied: true,
        });
        expect(windows.guidance?.kind).not.toBe('macos_permission');

        const recovered = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: MAC_READY,
            failure: null,
            macPermissionDenied: false,
        });
        expect(recovered.guidance).toBeNull();
    });

    it('does not invent a production app label in the permission guidance', () => {
        const denial = guidanceFor(wireFailure('scan_failed', 'access_denied'), {
            platform: 'macos',
        });
        expect(denial?.message).toContain('Veles Native Bridge');
        expect(denial?.message).not.toMatch(/signed|installer|\.app/i);
    });
});

describe('search, devices and connections', () => {
    it('renders scanning status and searchable device rows', () => {
        const view = buildViewModel(
            snapshot({
                scans: [
                    {
                        handle: 'a000000000000001',
                        status: 'started',
                        generation: 1,
                        deviceCount: 1,
                        startedAt: 1,
                        expiresAt: 2,
                        locallyExpired: false,
                    },
                ],
                devices: [
                    {
                        handle: 'b000000000000001',
                        label: 'Pixel test phone',
                        platformHint: 'winrt:opaque',
                        advertisementBytes: 0,
                        scanHandle: 'a000000000000001',
                        generation: 1,
                    },
                ],
            }),
            { phase: 'ready', ready: READY },
        );
        expect(view.scanStatusText).toContain('Searching');
        expect(view.devices).toHaveLength(1);
        expect(view.devices[0]).toMatchObject({
            label: 'Pixel test phone',
            canConnect: true,
            hintLabel: 'Unverified hint: winrt:opaque',
        });
        expect(view.controls.search.enabled).toBe(false);
        expect(view.controls.stopScan).toMatchObject({ enabled: true, visible: true });
    });

    it('renders a connected row with a provisional hint and disconnect control', () => {
        const view = buildViewModel(
            snapshot({
                connections: [
                    {
                        handle: 'c000000000000001',
                        deviceHandle: 'b000000000000001',
                        platformHint: 'winrt:refreshed',
                        status: 'connected',
                        generation: 1,
                        queuedOperations: 0,
                        queuedBytes: 0,
                        sendInFlight: false,
                    },
                ],
                devices: [
                    {
                        handle: 'b000000000000001',
                        label: 'Pixel test phone',
                        advertisementBytes: 0,
                        scanHandle: 'a000000000000001',
                        generation: 1,
                    },
                ],
            }),
            { phase: 'ready', ready: READY },
        );
        expect(view.connections[0]).toMatchObject({
            label: 'Pixel test phone',
            status: 'connected',
            canDisconnect: true,
            hintLabel: 'Unverified hint: winrt:refreshed',
        });
    });
});

describe('timeouts and replay guidance', () => {
    it('shows an explicit timeout error and no automatic replay control', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: READY,
            failure: localFailure('timeout', 'timeout', 'retryable'),
        });
        expect(view.error).toMatchObject({ code: 'timeout', recoverable: true });
        expect(view.guidance).toMatchObject({
            kind: 'timeout',
            noAutomaticReplay: true,
        });
        expect(view.guidance?.message).toContain('not replayed');
        expect(view.guidance?.actionLabel).not.toMatch(/send|replay/i);
    });

    it('shows an explicit ambiguous-send error without replay', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'ready',
            ready: READY,
            failure: wireFailure('send_failed', 'ambiguous_send', 'fatal'),
        });
        expect(view.error?.message).toContain('not replayed');
        expect(view.guidance?.kind).toBe('ambiguous_send');
        expect(view.guidance?.noAutomaticReplay).toBe(true);
    });
});

describe('connector.html static contract', () => {
    it('contains the required accessible/static elements and a responsive viewport', () => {
        const html = readFileSync(join(__dirname, '..', '..', 'connector.html'), 'utf8');
        for (const id of [
            'status',
            'host-guidance',
            'search-button',
            'stop-scan-button',
            'scan-status',
            'device-list',
            'phone-list',
            'error-banner',
            'reconnect-button',
            'shutdown-button',
            'diagnostics',
            'diagnostics-list',
        ]) {
            expect(html).toContain(`id="${id}"`);
        }
        expect(html).toContain('name="viewport"');
        expect(html).toContain('aria-live');
        expect(html).toContain('--veles-on-accent');
        expect(html).toContain('color: var(--veles-on-accent)');
        expect(html).toContain('./src/connector.ts');
        // Dynamic rendering must never depend on an inline event handler.
        expect(html).not.toMatch(/onclick=/i);
    });
});

// OTP-25 Task 12: the installer guidance keeps the two failure kinds apart, is
// user-invoked (Retry only), and never offers or implies a trust reset or an
// automatic replay.
describe('installGuidancePreservesTrustAndRetry', () => {
    function deepFreeze<T>(value: T): T {
        if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
            Object.freeze(value);
            for (const child of Object.values(value)) deepFreeze(child);
        }
        return value;
    }

    const forbidden =
        /reset|forget|re-?pair|clear|remove (?:the )?(?:trust|pair)|replay(?:ed)? (?:the|your)|auto(?:matic(?:ally)?)? (?:install|update)/i;

    it('keeps missing-host and incompatible-API guidance distinct and retry-only', () => {
        const missing = buildViewModel(deepFreeze(snapshot()), {
            phase: 'failed',
            failure: localFailure('missing_host'),
            system: 'windows',
        });
        const incompatible = buildViewModel(deepFreeze(snapshot()), {
            phase: 'failed',
            failure: localFailure('incompatible_api'),
        });

        expect(missing.guidance?.kind).toBe('missing_host');
        expect(incompatible.guidance?.kind).toBe('incompatible_api');
        expect(missing.guidance?.title).not.toBe(incompatible.guidance?.title);
        expect(missing.guidance?.message).toContain(
            'Install the Veles Native Bridge package for Windows',
        );
        expect(missing.guidance?.message).not.toMatch(/update/i);
        expect(incompatible.guidance?.message).toContain('Update the Veles Native Bridge');
        expect(incompatible.guidance?.message).not.toMatch(/install the/i);

        for (const view of [missing, incompatible]) {
            const guidance = view.guidance;
            expect(guidance).toMatchObject({
                actionLabel: 'Retry',
                canRetry: true,
                bleControlsEnabled: false,
                noAutomaticReplay: false,
            });
            // Trust survives installation: say so, and never offer to undo it.
            expect(guidance?.message).toMatch(/your phones stay paired/i);
            expect(guidance?.message).not.toMatch(forbidden);
            // Links are user-invoked: the page never fabricates or auto-opens a URL.
            expect(guidance?.message).not.toMatch(/https?:\/\//i);
            // Retry is the single recovery control; BLE and search stay off.
            expect(view.controls.reconnect).toMatchObject({ enabled: true, label: 'Retry' });
            expect(view.controls.ble).toBe(false);
            expect(view.controls.search.enabled).toBe(false);
            expect(view.controls.stopScan.enabled).toBe(false);
            expect(view.devices).toEqual([]);
            expect(view.connections).toEqual([]);
        }
    });
});

describe('recent codes and pull results', () => {
    const connected = snapshot({
        connections: [
            {
                handle: 'h1',
                status: 'connected',
                queuedOperations: 0,
                queuedBytes: 0,
                generation: 1,
                sendInFlight: false,
            },
        ],
    });
    const row = (session: PullSessionView | undefined, from = connected) =>
        buildViewModel(from, {
            phase: 'ready',
            ready: READY,
            ...(session === undefined ? {} : { pullSessions: new Map([['h1', session]]) }),
        }).connections[0];

    it.each<[PullState, string]>([
        [{ kind: 'pulling' }, 'Requesting recent codes…'],
        [{ kind: 'received', count: 1 }, 'Received 1 recent code.'],
        [{ kind: 'received', count: 3 }, 'Received 3 recent codes.'],
        [{ kind: 'empty' }, 'No recent codes on this phone.'],
        [{ kind: 'pushed' }, 'Received a new code.'],
        [
            { kind: 'blocked', policy: 0 },
            'The phone does not share codes while locked. Unlock it, then refresh.',
        ],
        [
            { kind: 'blocked', policy: 1 },
            'The phone does not share codes while its display is off. Turn it on, then refresh.',
        ],
    ])('says what the last pull did: %j', (pull, text) => {
        expect(row({ pull, removalPending: false })?.pullText).toBe(text);
    });

    it('offers refresh only for a connected full session that is idle', () => {
        expect(row({ removalPending: false })?.canRefresh).toBe(true);
        expect(row({ pull: { kind: 'empty' }, removalPending: false })?.canRefresh).toBe(true);
        expect(row({ pull: { kind: 'pulling' }, removalPending: false })?.canRefresh).toBe(false);
        expect(row({ removalPending: true })?.canRefresh).toBe(false);
        expect(row(undefined)).toMatchObject({ canRefresh: false, pullText: null });
        const leaving = snapshot({
            connections: [
                {
                    handle: 'h1',
                    status: 'disconnecting',
                    queuedOperations: 0,
                    queuedBytes: 0,
                    generation: 1,
                    sendInFlight: false,
                },
            ],
        });
        expect(row({ removalPending: false }, leaving)?.canRefresh).toBe(false);
    });

    it.each<[bigint, number, string]>([
        [10050n, 2, '100.50'],
        [5n, 2, '0.05'],
        [7n, 0, '7'],
        [18446744073709551615n, 8, '184467440737.09551615'],
    ])('formats %s at scale %i exactly', (magnitude, scale, text) => {
        expect(formatAmount(magnitude, scale)).toBe(text);
    });

    it('writes one line per event, without an empty merchant', () => {
        const event = {
            phoneInstallationId: 'aa',
            eventId: '01',
            receiptEpochSeconds: 0n,
            remainingLifetime: 60,
            code: '123456',
            merchant: 'Test Shop',
            amountMagnitude: 10050n,
            amountScale: 2,
            currency: 'THB',
        };
        const view = buildViewModel(snapshot(), {
            codes: [event, { ...event, eventId: '02', merchant: '' }].map((each) => ({
                event: each,
                remainingMillis: 1_000,
            })),
        });
        expect(view.codeCards.map((card) => [card.key, card.merchant, card.amount])).toEqual([
            ['aa:01', 'Test Shop', '100.50 THB'],
            ['aa:02', null, '100.50 THB'],
        ]);
    });

    it('explains a failed pull', () => {
        const view = buildViewModel(snapshot(), {
            phase: 'failed',
            ready: READY,
            failure: synthesizePullFailed(),
        });
        expect(view.error?.message).toBe(
            'A phone gave no usable answer, so its connection was closed.',
        );
        expect(view.guidance?.message).toBe('Connect to the phone again to retry.');
        expect(view.controls.search.enabled).toBe(true);
    });
});

describe('the page model', () => {
    const PEER_A = 'a1'.repeat(16);
    const PEER_B = 'b2'.repeat(16);
    const facts = (peerId: string, label: string) => ({
        peerId,
        label,
        fingerprint: peerId.slice(0, 4).toUpperCase(),
        record: 'active',
        failure: null,
        connectionHandle: null,
        sessionFull: false,
        connecting: false,
        reconnecting: false,
        searching: false,
        removing: false,
        chooseConnect: false,
    });
    const code = {
        remainingMillis: 600_000,
        event: {
            phoneInstallationId: PEER_A,
            eventId: 'e'.repeat(32),
            receiptEpochSeconds: 0n,
            remainingLifetime: 600,
            code: 'Q7X9Z1',
            merchant: 'Shop',
            amountMagnitude: 1n,
            amountScale: 0,
            currency: 'THB',
        },
    };

    function page() {
        return buildViewModel(
            snapshot({
                devices: [
                    {
                        handle: 'b000000000000001',
                        label: 'Found',
                        platformHint: 'winrt:secret-address',
                        advertisementBytes: 0,
                        scanHandle: 'a000000000000001',
                        generation: 1,
                    },
                ],
                connections: [
                    {
                        handle: 'c000000000000001',
                        status: 'connected',
                        platformHint: 'winrt:secret-address',
                        queuedOperations: 0,
                        queuedBytes: 0,
                    } as never,
                ],
            }),
            {
                phase: 'ready',
                ready: READY,
                phones: [
                    {
                        ...facts(PEER_A, 'Pixel 8'),
                        connectionHandle: 'c000000000000001',
                        sessionFull: true,
                    },
                    facts(PEER_B, 'Pixel 8'),
                ],
                codes: [code],
                codesLoaded: false,
                searchTarget: { kind: 'phone', peerId: PEER_B },
                userFailure: {
                    peerId: PEER_B,
                    failure: localFailure('authentication_failed'),
                    chosen: true,
                },
                notice: { kind: 'code_expired' },
            },
        );
    }

    it('holds the rows, cards, panel and messages of the page', () => {
        const view = page();
        expect(view.phones.map((row) => row.showFingerprint)).toEqual([true, true]);
        expect(view.codeCards[0]).toMatchObject({ phone: 'Pixel 8', fingerprint: 'A1A1' });
        expect(view.codesLoaded).toBe(false);
        expect(view.search).toMatchObject({ open: true, title: 'Find Pixel 8, B2B2' });
        expect(view.notice).toBe('This code has expired.');
        expect(view.reset).toBeNull();
        expect(view.error?.message).toBe(
            'This was not Pixel 8, B2B2, or it no longer trusts this computer. Choose another device, or remove Pixel 8, B2B2 here and pair it again.',
        );
    });

    it('holds no installation id, address or handle outside its own fields', () => {
        const { connections, devices, diagnostics, ...view } = page();
        void connections;
        void devices;
        void diagnostics;
        const own = new Set(['peerId', 'connectionHandle', 'handle', 'key']);
        const text = JSON.stringify(view, (name, value: unknown) =>
            own.has(name) ? undefined : value,
        );
        for (const secret of [PEER_A, PEER_B, 'secret-address', '000000000001']) {
            expect(text).not.toContain(secret);
        }
        expect(text.split('Q7X9Z1')).toHaveLength(2);
        expect(view.codeCards[0]?.code).toBe('Q7X9Z1');
    });
});

describe('automatic copy in the view model', () => {
    const snapshot = { scans: [], devices: [], connections: [], diagnostics: [] };

    it('is off without a context and titles the tab only for a failure', () => {
        const plain = buildViewModel(snapshot, {});
        expect(plain.automaticCopy.stateText).toBe('Automatic copy is off.');
        expect(plain.title).toBe('Veles OTP Connector');

        const failed = buildViewModel(snapshot, {
            automaticCopy: { state: 'on', result: { peerId: 'x', outcome: 'failed', attempt: 1 } },
        });
        expect(failed.title).toBe('Not copied – Veles OTP Connector');
    });
});

describe('status texts and controls by state', () => {
    const reconnect = {
        attempts: 1,
        maxAttempts: 3,
        scheduled: false,
        inFlight: false,
        suppressed: false,
        exhausted: false,
    };

    it.each([
        [{ inFlight: true, scheduled: true }, 'Reconnect attempt 1 of 3 in progress.'],
        [{ scheduled: true }, 'Reconnect attempt 2 of 3 pending.'],
        [{ scheduled: true, attempts: 3 }, 'Reconnect attempt 3 of 3 pending.'],
        [{ exhausted: true, attempts: 3 }, 'Reconnect stopped after 3 of 3 attempts.'],
        [{}, null],
    ])('reconnect %o', (state, text) => {
        const view = buildViewModel(snapshot(), { reconnect: { ...reconnect, ...state } });
        expect(view.reconnectStatusText).toBe(text);
    });

    it.each([
        ['starting', 'starting', 'Starting connector…', true],
        ['connecting_host', 'connecting', 'Connecting to the Veles Native Bridge…', true],
        ['ready', 'ready', 'Connector ready.', true],
        ['failed', 'failed', 'Starting connector…', true],
        ['disconnected', 'closed', 'Starting connector…', true],
        ['shut_down', 'closed', 'Native bridge shut down.', false],
    ] as const)('phase %s', (phase, host, text, canShutDown) => {
        const view = buildViewModel(snapshot(), { phase });
        expect(view.host.state).toBe(host);
        expect(view.statusText).toBe(text);
        expect(view.controls.shutdown.enabled).toBe(canShutDown);
        expect(view.controls.search.enabled).toBe(phase === 'ready');
    });

    it.each([
        ['starting', false, 'Starting search…', false, false],
        ['started', false, 'Searching · 1 phone found.', true, true],
        ['started', true, 'Searching · 1 phone found.', true, false],
        ['stopping', false, 'Stopping search · 1 phone found.', true, false],
        ['stopped', false, 'Not searching.', false, false],
    ] as const)('scan %s, expired %s', (status, locallyExpired, text, visible, enabled) => {
        const scan = {
            handle: 'a000000000000001',
            status,
            generation: 1,
            deviceCount: 1,
            startedAt: 0,
            expiresAt: 1,
            locallyExpired,
        };
        const view = buildViewModel(snapshot({ scans: [scan] }), { phase: 'ready' });
        expect(view.scanStatusText).toBe(text);
        expect(view.controls.stopScan).toMatchObject({ visible, enabled });
    });
});

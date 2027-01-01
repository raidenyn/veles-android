import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConnectorAction } from '../../src/connector';
import { DocumentConnectorView } from '../../src/connector/page-view';
import type { ConnectorSnapshot } from '../../src/connector/state';
import { buildViewModel, type ViewModelContext } from '../../src/connector/view-model';
import { fakeDocument, type FakeDocument } from './fake-dom';

const HTML = readFileSync(join(__dirname, '..', '..', 'connector.html'), 'utf8');

afterEach(() => vi.unstubAllGlobals());

const EMPTY: ConnectorSnapshot = { scans: [], devices: [], connections: [], diagnostics: [] };
const READY = {
    apiVersion: 1,
    bridgeVersion: 'veles-bridge-1.0.0',
    platform: 'windows' as const,
    capabilities: [],
};

const PHONE = {
    peerId: 'peer-1',
    label: 'Pixel 8',
    fingerprint: '3D9F 07B2 C41A',
    record: 'active',
    failure: null,
    connectionHandle: null,
    sessionFull: false,
    connecting: false,
    reconnecting: false,
    searching: false,
    removing: false,
    chooseConnect: false,
};

const CODE = {
    remainingMillis: 600_000,
    event: {
        phoneInstallationId: 'peer-1',
        eventId: 'e1',
        receiptEpochSeconds: 0n,
        remainingLifetime: 600,
        code: '00A1B2',
        merchant: '<b>x</b>',
        amountMagnitude: 1n,
        amountScale: 0,
        currency: 'THB',
    },
};

const DEVICE = {
    handle: 'b1',
    label: 'Found phone',
    platformHint: 'winrt:address',
    advertisementBytes: 0,
    scanHandle: 'a1',
    generation: 1,
};

function page() {
    const document: FakeDocument = fakeDocument();
    const view = new DocumentConnectorView(document as unknown as Document);
    const actions: ConnectorAction[] = [];
    view.onAction((action) => actions.push(action));
    const render = (context: ViewModelContext = {}, snapshot: Partial<ConnectorSnapshot> = {}) =>
        view.render(
            buildViewModel({ ...EMPTY, ...snapshot }, { phase: 'ready', ready: READY, ...context }),
        );
    const get = (id: string) => document.getElementById(id);
    return { document, view, actions, render, get };
}

describe('connector page view', () => {
    it('has every element of the page, in its order', () => {
        const ids = [
            'status',
            'host-status',
            'host-guidance',
            'guidance-text',
            'bridge-link',
            'error-banner',
            'page-notice',
            'reset-panel',
            'reset-text',
            'reset-button',
            'codes-section',
            'codes-heading',
            'code-list',
            'codes-empty',
            'copy-section',
            'copy-heading',
            'copy-state',
            'copy-help',
            'copy-result',
            'copy-button',
            'phones-section',
            'phones-heading',
            'phone-list',
            'phones-empty',
            'pair-button',
            'search-panel',
            'search-heading',
            'scan-status',
            'device-list',
            'search-button',
            'stop-scan-button',
            'close-search-button',
            'pairing-panel',
            'pairing-heading',
            'pairing-text',
            'pairing-form',
            'pairing-input',
            'pairing-submit',
            'pairing-retry',
            'pairing-close',
            'remove-dialog',
            'reset-dialog',
            'reconnect-button',
            'shutdown-button',
            'reconnect-status',
            'announcer',
            'diagnostics',
            'diagnostics-list',
        ];
        const at = ids.map((id) => HTML.indexOf(`id="${id}"`));
        expect(ids.filter((_id, n) => at[n] < 0)).toEqual([]);
        expect(at).toEqual([...at].sort((a, b) => a - b));
        expect(HTML).not.toContain('connection-list');
        // The clipboard test belongs to the development build, which creates it by script.
        expect(HTML).not.toContain('id="synthetic-copy');
    });

    it('links to the releases of the bridge without giving the page away', () => {
        const link = /<a\s[^>]*id="bridge-link"[^>]*>/.exec(HTML)?.[0] ?? '';
        expect(link).toContain('href="https://github.com/raidenyn/veles-android/releases"');
        expect(link).toContain('target="_blank"');
        expect(link).toContain('rel="noopener noreferrer"');
    });

    it('makes no list a live region', () => {
        expect(HTML.match(/<(ul|ol)\b[^>]*aria-live[^>]*>/g)).toBeNull();
    });

    it('shows cards and rows as text', () => {
        const { document, render, get } = page();
        render({ phones: [PHONE], codes: [CODE] });
        expect(document.texts('code-list')).toEqual([
            'Pixel 8',
            '00A1B2',
            '<b>x</b>',
            '1 THB',
            'just now',
            '10 min left',
            'Copy',
        ]);
        expect(document.created).not.toContain('b');
        expect(document.texts('phone-list')).toEqual([
            'Pixel 8',
            '3D9F 07B2 C41A',
            'Not connected',
            'Connect',
            'Disconnect',
            'Refresh codes',
            'Remove',
        ]);
        expect(document.find('phone-list', '3D9F 07B2 C41A').hidden).toBe(true);
        expect(document.find('phone-list', 'Disconnect').hidden).toBe(true);
        expect(document.find('phone-list', 'Connect').getAttribute('aria-label')).toBe(
            'Connect Pixel 8',
        );
        expect(get('codes-empty').hidden).toBe(true);
        expect(get('phones-empty').hidden).toBe(true);
    });

    it('says when there is nothing, once the codes were read', () => {
        const { render, get } = page();
        render({ codesLoaded: false });
        expect(get('codes-empty').hidden).toBe(true);
        render();
        expect(get('codes-empty').hidden).toBe(false);
        expect(get('phones-empty').hidden).toBe(false);
    });

    it('shows automatic copy, its result and the tab title', () => {
        const { document, render, get } = page();
        render({ phones: [PHONE], automaticCopy: { state: 'loading', result: null } });
        expect(get('copy-state').textContent).toBe('Reading the setting…');
        expect(get('copy-button').disabled).toBe(true);
        expect(document.title).toBe('Veles OTP Connector');

        const failed = { peerId: 'peer-1', outcome: 'failed', attempt: 2 } as const;
        render({ phones: [PHONE], automaticCopy: { state: 'on', result: failed } });
        expect(get('copy-button').textContent).toBe('Turn off automatic copy');
        expect(get('copy-button').disabled).toBe(false);
        expect(get('copy-result').textContent).toContain('could not be copied');
        expect(get('copy-result').textContent.endsWith('\u00a0')).toBe(true);
        expect(get('copy-result').className).toBe('failed');
        expect(document.title).toBe('Not copied – Veles OTP Connector');

        render({ phones: [PHONE], automaticCopy: { state: 'off', result: null } });
        expect(get('copy-result').textContent).toBe('');
        expect(get('copy-result').hidden).toBe(false);
        expect(get('copy-result').className).toBe('');
        expect(document.title).toBe('Veles OTP Connector');
    });

    it('rewrites the result line only for a new result', () => {
        const { render, get } = page();
        const copied = { peerId: 'peer-1', outcome: 'copied', attempt: 1 } as const;
        const shown = { phones: [PHONE], automaticCopy: { state: 'on', result: copied } } as const;
        render(shown);
        const writes = get('copy-result').textWrites;
        render(shown);
        expect(get('copy-result').textWrites).toBe(writes);
        render({ ...shown, automaticCopy: { state: 'on', result: { ...copied, attempt: 2 } } });
        expect(get('copy-result').textWrites).toBe(writes + 1);
    });

    it('keeps the announcement of the new code beside the copy result', () => {
        const { render, get } = page();
        render({ phones: [PHONE], codes: [], automaticCopy: { state: 'on', result: null } });
        render({ phones: [PHONE], codes: [CODE], automaticCopy: { state: 'on', result: null } });
        const copied = { peerId: 'peer-1', outcome: 'copied', attempt: 1 } as const;
        render({ phones: [PHONE], codes: [CODE], automaticCopy: { state: 'on', result: copied } });

        expect(get('announcer').textContent).toBe('1 new code from Pixel 8');
        expect(get('copy-result').textContent).not.toContain('00A1B2');
        expect(HTML).toMatch(/id="copy-result"[^>]*role="status"[^>]*aria-live="polite"/);
    });

    it('keeps the diagnostic lines that did not change', () => {
        const { render, get } = page();
        const diagnostics = [{ at: 1, direction: 'local' as const, type: 'scan' }];
        render({}, { diagnostics });
        const line = get('diagnostics-list').children[0];
        render({}, { diagnostics: [...diagnostics, ...diagnostics] });
        expect(get('diagnostics-list').children[0] === line).toBe(true);
        expect(get('diagnostics-list').children).toHaveLength(2);
        render({}, { diagnostics });
        expect(get('diagnostics-list').children).toHaveLength(1);
    });

    it('hides the panels that are not in use', () => {
        const { render, get } = page();
        render();
        for (const id of ['search-panel', 'pairing-panel', 'reset-panel', 'page-notice']) {
            expect(get(id).hidden, id).toBe(true);
        }
        expect(get('host-guidance').hidden).toBe(true);
    });

    it('shows the guidance with its link only when a download helps', () => {
        const { render, get } = page();
        render({ phase: 'failed', ready: null, system: 'windows', failure: missingHost() });
        expect(get('host-guidance').hidden).toBe(false);
        expect(get('guidance-text').textContent).toContain('package for Windows');
        expect(get('bridge-link').hidden).toBe(false);
        render({ phase: 'failed', ready: null, system: 'other', failure: missingHost() });
        expect(get('bridge-link').hidden).toBe(true);
    });

    it('shows the label of a found device and not its address', () => {
        const { document, render, get } = page();
        render(
            { searchTarget: { kind: 'phone', peerId: 'peer-1' }, phones: [PHONE], listScan: 'a1' },
            { devices: [DEVICE] },
        );
        expect(get('search-panel').hidden).toBe(false);
        expect(get('search-heading').textContent).toBe('Find Pixel 8');
        expect(document.texts('device-list')).toEqual(['Found phone', 'Connect']);
    });

    it('says on the entry what the page does with a found device', () => {
        const { document, render, get } = page();
        const show = (trial?: 'trying' | 'next' | 'failed') => {
            render(
                {
                    searchTarget: { kind: 'phone', peerId: 'peer-1' },
                    phones: [PHONE],
                    listScan: 'a1',
                    trials: new Map(trial === undefined ? [] : [['b1', trial]]),
                },
                { devices: [DEVICE] },
            );
            return document.texts('device-list');
        };
        show();
        const button = document.find('device-list', 'Connect');
        document.activeElement = button;
        const status = () =>
            get('device-list')
                .all()
                .filter((each) => each.className === 'muted')[0];

        expect(status().hidden).toBe(true);
        expect(show('trying')).toEqual(['Found phone', 'Trying…', 'Connect']);
        expect(show('next')).toEqual(['Found phone', 'Next', 'Connect']);
        expect(show('failed')).toEqual(['Found phone', 'Did not connect', 'Connect']);
        expect(document.find('device-list', 'Connect')).toBe(button);
        expect(document.activeElement).toBe(button);
        expect((button as unknown as { disabled: boolean }).disabled).toBe(false);
    });

    it('shows one pairing panel for each step', () => {
        const { render, get } = page();
        const step = (pairing: ViewModelContext['pairing']) => {
            render({ pairing });
            return {
                search: !get('search-panel').hidden,
                pairing: !get('pairing-panel').hidden,
                form: !get('pairing-form').hidden,
                retry: !get('pairing-retry').hidden,
                close: get('pairing-close').textContent,
            };
        };
        expect(step({ step: 'choose' })).toMatchObject({ search: true, pairing: false });
        expect(step({ step: 'code', device: 'Pixel', invalid: false })).toMatchObject({
            search: false,
            pairing: true,
            form: true,
            retry: false,
            close: 'Cancel',
        });
        expect(step({ step: 'running', device: 'Pixel' })).toMatchObject({
            form: false,
            close: 'Cancel',
        });
        expect(step({ step: 'failed' })).toMatchObject({ retry: true, close: 'Close' });
        expect(step({ step: 'paired', label: 'P', fingerprint: 'F' })).toMatchObject({
            retry: false,
            close: 'Close',
        });
    });

    it('sends the action of each button', () => {
        const { document, actions, render, get } = page();
        const click = (target: ReturnType<typeof get>) => {
            document.click(target);
            return actions.at(-1);
        };
        render({
            phones: [
                PHONE,
                { ...PHONE, peerId: 'peer-2', connectionHandle: 'c1', sessionFull: true },
            ],
            codes: [CODE],
        });
        const phoneButtons = get('phone-list')
            .all()
            .filter((each) => each.tagName === 'button' && !each.hidden && each.dataset.action);
        const sent = phoneButtons
            .filter((each) => each.dataset.action !== 'ask_remove')
            .map((each) => click(each));
        expect(sent).toEqual([
            { type: 'connect_phone', peerId: 'peer-1' },
            { type: 'disconnect', connectionHandle: 'c1' },
            { type: 'refresh_codes', connectionHandle: 'c1' },
        ]);
        expect(click(document.find('code-list', 'Copy'))).toEqual({
            type: 'copy_code',
            key: 'peer-1:e1',
        });
        expect(click(get('pair-button'))).toEqual({ type: 'open_pairing' });
        expect(click(get('pairing-retry'))).toEqual({ type: 'open_pairing' });
        expect(click(get('pairing-close'))).toEqual({ type: 'close_pairing' });
        expect(click(get('search-button'))).toEqual({ type: 'search' });
        expect(click(get('close-search-button'))).toEqual({ type: 'close_search' });
        expect(click(get('reconnect-button'))).toEqual({ type: 'retry' });
        expect(click(get('shutdown-button'))).toEqual({ type: 'shutdown' });

        render(
            { searchTarget: { kind: 'phone', peerId: 'peer-1' }, listScan: 'a1' },
            {
                devices: [DEVICE],
                scans: [
                    {
                        handle: 'a1',
                        status: 'started',
                        deviceCount: 1,
                        generation: 1,
                        startedAt: 0,
                        expiresAt: 1,
                        locallyExpired: false,
                    },
                ],
            },
        );
        expect(click(get('stop-scan-button'))).toEqual({ type: 'stop_scan', handle: 'a1' });
        expect(click(document.find('device-list', 'Connect'))).toEqual({
            type: 'connect',
            deviceHandle: 'b1',
        });
    });

    it('stops listening when disposed', () => {
        const { document, view } = page();
        view.dispose();
        expect(document.listeners.has('click')).toBe(false);
    });
});

function missingHost() {
    return {
        type: 'error' as const,
        code: 'missing_host' as const,
        stage: 'missing_host',
        recoverability: 'fatal' as const,
        synthesized: true as const,
    };
}

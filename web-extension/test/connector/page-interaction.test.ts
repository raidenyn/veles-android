import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConnectorAction } from '../../src/connector';
import { DocumentConnectorView } from '../../src/connector/page-view';
import type { PhoneFacts } from '../../src/connector/phones';
import { buildViewModel, type ViewModelContext } from '../../src/connector/view-model';
import { fakeDocument, type FakeDocument, type FakeElement } from './fake-dom';

const HTML = readFileSync(join(__dirname, '..', '..', 'connector.html'), 'utf8');

afterEach(() => vi.unstubAllGlobals());

const READY = {
    apiVersion: 1,
    bridgeVersion: 'veles-bridge-1.0.0',
    platform: 'windows' as const,
    capabilities: [],
};

function phone(overrides: Partial<PhoneFacts> = {}): PhoneFacts {
    return {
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
        ...overrides,
    };
}

function code(eventId: string, phoneId = 'peer-1') {
    return {
        remainingMillis: 600_000,
        event: {
            phoneInstallationId: phoneId,
            eventId,
            receiptEpochSeconds: 0n,
            remainingLifetime: 600,
            code: '00A1B2',
            merchant: 'Shop',
            amountMagnitude: 1n,
            amountScale: 0,
            currency: 'THB',
        },
    };
}

/** The elements of `connector.html` that hold each other. */
const INSIDE: Record<string, string[]> = {
    'codes-section': ['codes-heading', 'code-list'],
    'phones-section': ['phones-heading', 'phone-list', 'pair-button'],
    'search-panel': ['search-heading', 'device-list', 'close-search-button'],
    'pairing-panel': ['pairing-heading', 'pairing-form', 'pairing-retry', 'pairing-close'],
    'pairing-form': ['pairing-input', 'pairing-submit'],
};

function page() {
    const document: FakeDocument = fakeDocument();
    const get = (id: string): FakeElement => document.getElementById(id);
    for (const [outer, inner] of Object.entries(INSIDE)) get(outer).append(...inner.map(get));
    const view = new DocumentConnectorView(document as unknown as Document);
    const actions: ConnectorAction[] = [];
    const codes: string[] = [];
    view.onAction((action) => actions.push(action));
    view.onPairingCode((typed) => codes.push(typed));
    const render = (context: ViewModelContext = {}) =>
        view.render(
            buildViewModel(
                { scans: [], devices: [], connections: [], diagnostics: [] },
                { phase: 'ready', ready: READY, ...context },
            ),
        );
    return { document, view, actions, codes, render, get };
}

const SEARCH = { searchTarget: { kind: 'phone', peerId: 'peer-1' } as const };
const CODE_STEP = { pairing: { step: 'code', device: 'Pixel', invalid: false } as const };

describe('focus in the lists', () => {
    it('stays on the same button while another phone delivers', () => {
        const { document, render, get } = page();
        const phones = [phone(), phone({ peerId: 'peer-2', label: 'Galaxy' })];
        render({ phones, codes: [code('e1')] });
        const copy = document.find('code-list', 'Copy');
        copy.focus();

        render({ phones, codes: [code('e2', 'peer-2'), code('e1')] });
        expect(document.activeElement).toBe(copy);
        expect(get('code-list').children).toHaveLength(2);
    });

    it('goes to the heading when the focused card or row goes', () => {
        const { document, render, get } = page();
        render({ phones: [phone()], codes: [code('e1')] });
        document.find('code-list', 'Copy').focus();
        render({ phones: [phone()] });
        expect(document.activeElement).toBe(get('codes-heading'));

        document.find('phone-list', 'Remove').focus();
        render();
        expect(document.activeElement).toBe(get('phones-heading'));
        expect(HTML).toContain('id="codes-heading" tabindex="-1"');
        expect(HTML).toContain('id="phones-heading" tabindex="-1"');
    });

    it('goes to the next button of the row when the focused one cannot be used', () => {
        const { document, render, get } = page();
        render({ phones: [phone()] });
        document.find('phone-list', 'Connect').focus();
        render({ phones: [phone({ connecting: true })] });
        expect(document.activeElement).toBe(document.find('phone-list', 'Remove'));

        render({ phones: [phone({ removing: true })] });
        expect(document.activeElement).toBe(get('phones-heading'));
    });

    it('stays put when the focus is elsewhere', () => {
        const { document, render, get } = page();
        render({ phones: [phone()] });
        get('reconnect-button').focus();
        render();
        expect(document.activeElement).toBe(get('reconnect-button'));
    });
});

describe('the automatic copy button', () => {
    it('asks for the other state and keeps the focus', () => {
        const { document, actions, render, get } = page();
        render({ automaticCopy: { state: 'off', result: null } });
        document.click(get('copy-button'));
        render({ automaticCopy: { state: 'on', result: null } });
        expect(document.activeElement).toBe(get('copy-button'));
        document.click(get('copy-button'));

        expect(actions).toEqual([
            { type: 'set_automatic_copy', on: true },
            { type: 'set_automatic_copy', on: false },
        ]);
    });
});

describe('focus of the panels', () => {
    it('goes to a panel that the user opens and back when it closes', () => {
        const { document, render, get } = page();
        render({ phones: [phone()] });
        const connect = document.find('phone-list', 'Connect');
        document.click(connect);
        render({ phones: [phone({ searching: true })], ...SEARCH, searchByUser: true });
        expect(document.activeElement).toBe(get('search-heading'));

        render({ phones: [phone()] });
        expect(document.activeElement).toBe(connect);
    });

    it('enters the search that takes the place of a finished pairing panel', () => {
        const { document, render, get } = page();
        const paired = { pairing: { step: 'paired', label: 'P', fingerprint: 'F' } as const };
        render({ phones: [phone()], ...paired });
        const connect = document.find('phone-list', 'Connect');
        document.click(connect);
        render({ phones: [phone({ searching: true })], ...SEARCH, searchByUser: true });
        expect(document.activeElement).toBe(get('search-heading'));

        render({ phones: [phone()] });
        expect(document.activeElement).toBe(connect);
    });

    it('goes back to the pair button when the closed panel stays for a moment', () => {
        const { document, render, get } = page();
        render();
        document.click(get('pair-button'));
        render({ pairing: { step: 'choose' } });
        document.click(get('close-search-button'));
        // The pairing is closed and its scan is not stopped yet.
        render({ searchTarget: { kind: 'pair' }, searchByUser: true });
        render();
        expect(document.activeElement).toBe(get('pair-button'));
    });

    it('goes back to the pair button after a pairing', () => {
        const { document, render, get } = page();
        render();
        document.click(get('pair-button'));
        render({ pairing: { step: 'choose' } });
        expect(document.activeElement).toBe(get('search-heading'));
        render();
        expect(document.activeElement).toBe(get('pair-button'));
    });

    it('goes to the phones heading when the button that opened the panel is gone', () => {
        const { document, render, get } = page();
        render({ phones: [phone()] });
        document.click(document.find('phone-list', 'Connect'));
        render({ phones: [phone()], ...SEARCH, searchByUser: true });
        render();
        expect(document.activeElement).toBe(get('phones-heading'));
    });

    it('does not move for a search that opens by itself', () => {
        const { document, render, get } = page();
        render({ phones: [phone()] });
        get('reconnect-button').focus();
        render({ phones: [phone({ searching: true })], ...SEARCH });
        expect(document.activeElement).toBe(get('reconnect-button'));
        expect(get('announcer').textContent).toBe('Searching for Pixel 8');
        render({ phones: [phone()] });
        expect(document.activeElement).toBe(get('reconnect-button'));
    });

    it('leaves the focus that the user took out of a panel', () => {
        const { document, render, get } = page();
        render({ pairing: { step: 'paired', label: 'P', fingerprint: 'F' } });
        document.activeElement = null;
        render({ pairing: { step: 'paired', label: 'P', fingerprint: 'F' } });
        expect(document.activeElement).toBeNull();
        render();
        expect(document.activeElement).toBeNull();
        expect(get('pairing-panel').hidden).toBe(true);
    });

    it('goes to the phones heading when a search that opened by itself closes on it', () => {
        const { document, render, get } = page();
        render({ phones: [phone({ searching: true })], ...SEARCH });
        get('close-search-button').focus();
        render({ phones: [phone()] });
        expect(document.activeElement).toBe(get('phones-heading'));
    });

    it('announces what a copy and a pairing came to', () => {
        const { render, get } = page();
        render({ phones: [phone()], codes: [code('e1')] });
        const copy = { key: 'peer-1:e1', result: 'failed' } as const;
        render({ phones: [phone()], codes: [code('e1')], copy });
        expect(get('announcer').textContent).toContain('Could not copy');
        render({
            pairing: { step: 'paired', label: 'Pixel', fingerprint: '3D9F' },
            searchByUser: true,
        });
        expect(get('announcer').textContent).toContain('Pixel is paired');
        render({ pairing: { step: 'failed' }, searchByUser: true });
        expect(get('announcer').textContent).toContain('Pairing did not work');
        expect(get('announcer').textContent).not.toContain('00A1B2');
    });

    it('announces a new code', () => {
        const { render, get } = page();
        render({ phones: [phone()] });
        render({ phones: [phone()], codes: [code('e1')] });
        expect(get('announcer').textContent).toBe('1 new code from Pixel 8');
    });
});

describe('the code input', () => {
    function typing() {
        const made = page();
        made.render(CODE_STEP);
        made.get('pairing-input').value = '000042';
        return made;
    }

    it('is a numeric field with a label that takes the focus', () => {
        const { document, render, get } = page();
        render(CODE_STEP);
        expect(document.activeElement).toBe(get('pairing-input'));
        expect(HTML).toContain('<label for="pairing-input">');
        const input = /<input\s[^>]*id="pairing-input"[^>]*>/.exec(HTML)?.[0] ?? '';
        for (const attribute of ['inputmode="numeric"', 'autocomplete="off"', 'maxlength="6"']) {
            expect(input).toContain(attribute);
        }
    });

    it('marks an invalid entry and says why', () => {
        const { render, get } = page();
        render({ pairing: { step: 'code', device: 'Pixel', invalid: true } });
        expect(get('pairing-input').getAttribute('aria-invalid')).toBe('true');
        expect(get('pairing-input').getAttribute('aria-describedby')).toBe('pairing-text');
        render(CODE_STEP);
        expect(get('pairing-input').getAttribute('aria-invalid')).toBeNull();
        expect(get('pairing-input').getAttribute('aria-describedby')).toBeNull();
    });

    it('gives the digits to its listener once and keeps none', () => {
        const { document, codes, actions, get } = typing();
        document.submit(get('pairing-form'));
        expect(codes).toEqual(['000042']);
        expect(get('pairing-input').value).toBe('');
        expect(actions).toEqual([]);
    });

    it.each([
        [
            'cancel',
            (made: ReturnType<typeof page>) => made.document.click(made.get('pairing-close')),
        ],
        [
            'the pairing succeeds',
            (made: ReturnType<typeof page>) =>
                made.render({ pairing: { step: 'paired', label: 'P', fingerprint: 'F' } }),
        ],
        [
            'it fails',
            (made: ReturnType<typeof page>) => made.render({ pairing: { step: 'failed' } }),
        ],
        ['the page goes', (made: ReturnType<typeof page>) => made.view.dispose()],
    ])('is empty after %s', (_name, end) => {
        const made = typing();
        end(made);
        expect(made.get('pairing-input').value).toBe('');
        expect(made.codes).toEqual([]);
    });
});

describe('remove and reset', () => {
    function asked(phones = [phone()]) {
        const made = page();
        made.render({ phones });
        made.document.click(made.document.find('phone-list', 'Remove'));
        return made;
    }

    it('asks with the name of the phone before it removes', () => {
        const { document, actions, get } = asked();
        expect(get('remove-dialog').open).toBe(true);
        expect(get('remove-text').textContent).toContain('Remove Pixel 8?');
        expect(actions).toEqual([]);

        document.click(get('remove-confirm'));
        document.click(get('remove-confirm'));
        expect(actions).toEqual([{ type: 'remove_phone', peerId: 'peer-1' }]);
        expect(get('remove-dialog').open).toBe(false);
    });

    it.each([
        [
            'Cancel',
            (made: ReturnType<typeof page>) => made.document.click(made.get('remove-cancel')),
        ],
        ['Escape', (made: ReturnType<typeof page>) => made.get('remove-dialog').close()],
    ])('sends nothing on %s', (_name, leave) => {
        const made = asked();
        leave(made);
        made.document.click(made.get('remove-confirm'));
        expect(made.get('remove-dialog').open).toBe(false);
        expect(made.actions).toEqual([]);
    });

    it('closes the dialog of a phone that goes', () => {
        const { document, actions, render, get } = asked();
        render();
        expect(get('remove-dialog').open).toBe(false);
        document.click(get('remove-confirm'));
        expect(actions).toEqual([]);
    });

    it('warns before a reset and sends it once', () => {
        const { document, actions, render, get } = page();
        render({ trustStatus: 're-pair-required' });
        document.click(get('reset-button'));
        expect(get('reset-dialog').open).toBe(true);
        const warning = /<p id="reset-warning">([\s\S]*?)<\/p>/
            .exec(HTML)?.[1]
            .replace(/\s+/g, ' ');
        expect(warning).toContain('Every phone must be paired again');
        expect(warning).toContain('must remove this computer');

        document.click(get('reset-cancel'));
        document.click(get('reset-confirm'));
        expect(actions).toEqual([]);

        document.click(get('reset-button'));
        document.click(get('reset-confirm'));
        document.click(get('reset-confirm'));
        expect(actions).toEqual([{ type: 'reset_pairing' }]);
    });

    it('closes the reset dialog when the store is readable again', () => {
        const { document, render, get } = page();
        render({ trustStatus: 're-pair-required' });
        document.click(get('reset-button'));
        render({ trustStatus: 'ok' });
        expect(get('reset-dialog').open).toBe(false);
    });
});

// The connector page in the DOM. Every text is written as text; no list is rebuilt.

import type { ConnectorAction, ConnectorView } from '../connector';
import type { CodeCard } from './code-cards';
import { setText, updateKeyedList } from './keyed-list';
import type { FoundDevice } from './panels';
import type { PhoneRow, RowAction } from './phones';
import type { ConnectorViewModel, ControlState } from './view-model';

const UI_HISTORY_NOTE = 'Latest 50 entries';

/** The action of a button, from the argument it carries. */
const ACTIONS: ReadonlyMap<string, (arg: string) => ConnectorAction> = new Map<
    string,
    (arg: string) => ConnectorAction
>([
    ['search', () => ({ type: 'search' })],
    ['retry', () => ({ type: 'retry' })],
    ['shutdown', () => ({ type: 'shutdown' })],
    ['open_pairing', () => ({ type: 'open_pairing' })],
    ['close_pairing', () => ({ type: 'close_pairing' })],
    ['close_search', () => ({ type: 'close_search' })],
    ['stop_scan', (handle) => ({ type: 'stop_scan', handle })],
    ['connect', (deviceHandle) => ({ type: 'connect', deviceHandle })],
    ['connect_phone', (peerId) => ({ type: 'connect_phone', peerId })],
    ['disconnect', (connectionHandle) => ({ type: 'disconnect', connectionHandle })],
    ['refresh_codes', (connectionHandle) => ({ type: 'refresh_codes', connectionHandle })],
    ['copy_code', (key) => ({ type: 'copy_code', key })],
]);

/** The elements the page writes, by their ids. */
const IDS = {
    status: 'status',
    hostStatus: 'host-status',
    hostGuidance: 'host-guidance',
    guidanceText: 'guidance-text',
    bridgeLink: 'bridge-link',
    errorBanner: 'error-banner',
    pageNotice: 'page-notice',
    resetPanel: 'reset-panel',
    resetText: 'reset-text',
    reset: 'reset-button',
    codeList: 'code-list',
    codesEmpty: 'codes-empty',
    phoneList: 'phone-list',
    phonesEmpty: 'phones-empty',
    pair: 'pair-button',
    searchPanel: 'search-panel',
    searchHeading: 'search-heading',
    scanStatus: 'scan-status',
    deviceList: 'device-list',
    search: 'search-button',
    stopScan: 'stop-scan-button',
    closeSearch: 'close-search-button',
    pairingPanel: 'pairing-panel',
    pairingHeading: 'pairing-heading',
    pairingText: 'pairing-text',
    pairingForm: 'pairing-form',
    pairingRetry: 'pairing-retry',
    pairingClose: 'pairing-close',
    reconnect: 'reconnect-button',
    reconnectStatus: 'reconnect-status',
    shutdown: 'shutdown-button',
    diagnostics: 'diagnostics',
    diagnosticsList: 'diagnostics-list',
} as const;

type Elements = Record<keyof typeof IDS, HTMLElement>;

/** The buttons of the page that always carry the same action. */
const FIXED_ACTIONS: readonly (readonly [keyof typeof IDS, string])[] = [
    ['reset', 'ask_reset'],
    ['pair', 'open_pairing'],
    ['search', 'search'],
    ['stopScan', 'stop_scan'],
    ['closeSearch', 'close_search'],
    ['pairingRetry', 'open_pairing'],
    ['pairingClose', 'close_pairing'],
    ['reconnect', 'retry'],
    ['shutdown', 'shutdown'],
];

export function requireElement(document: Document, id: string): HTMLElement {
    const element = document.getElementById(id);
    if (element === null) throw new Error(`connector page is missing #${id}`);
    return element;
}

export function actionButton(
    document: Document,
    action: string,
    label: string,
    arg?: string,
): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.action = action;
    if (arg !== undefined) button.dataset.handle = arg;
    return button;
}

/** Shows the text, or hides the element while there is none. */
function optionalText(element: HTMLElement, text: string | null): void {
    setText(element, text ?? '');
    element.hidden = text === null;
}

function setControl(element: HTMLElement, control: ControlState): void {
    setText(element, control.label);
    (element as HTMLButtonElement).disabled = !control.enabled;
    element.hidden = !control.visible;
}

function setRowAction(button: HTMLElement, action: RowAction): void {
    button.setAttribute('aria-label', action.label);
    button.hidden = !action.visible;
    (button as HTMLButtonElement).disabled = !action.enabled;
}

/** A list item made of one span for each part, then its buttons. */
function listItem(
    document: Document,
    parts: readonly string[],
    buttons: readonly HTMLElement[],
): HTMLElement {
    const item = document.createElement('li');
    for (const part of parts) {
        const span = document.createElement('span');
        span.className = part;
        item.append(span);
    }
    item.append(...buttons);
    return item;
}

function part(item: HTMLElement, at: number): HTMLElement {
    return item.children[at] as HTMLElement;
}

const CARD_PARTS = [
    'name',
    'fingerprint',
    'code',
    'merchant',
    'amount',
    'age',
    'left',
    'copy-result',
];

function updateCard(item: HTMLElement, card: CodeCard): void {
    setText(part(item, 0), card.phone);
    optionalText(part(item, 1), card.fingerprint);
    setText(part(item, 2), card.code);
    optionalText(part(item, 3), card.merchant);
    setText(part(item, 4), card.amount);
    setText(part(item, 5), card.age);
    setText(part(item, 6), card.left);
    optionalText(part(item, 7), card.copyResult);
    part(item, 8).setAttribute('aria-label', card.copyLabel);
}

const ROW_PARTS = ['name', 'fingerprint', 'state', 'pull', 'note'];
const ROW_BUTTONS = [
    ['connect_phone', 'Connect'],
    ['disconnect', 'Disconnect'],
    ['refresh_codes', 'Refresh codes'],
    ['ask_remove', 'Remove'],
] as const;

function createRow(document: Document, row: PhoneRow): HTMLElement {
    const buttons = ROW_BUTTONS.map(([action, label]) =>
        actionButton(document, action, label, row.peerId),
    );
    return listItem(document, ROW_PARTS, buttons);
}

function updateRow(item: HTMLElement, row: PhoneRow): void {
    setText(part(item, 0), row.name);
    setText(part(item, 1), row.fingerprint);
    part(item, 1).hidden = !row.showFingerprint;
    setText(part(item, 2), row.stateText);
    optionalText(part(item, 3), row.pullText);
    optionalText(part(item, 4), row.note);
    const actions = [row.connect, row.disconnect, row.refresh, row.remove];
    actions.forEach((action, at) => setRowAction(part(item, ROW_PARTS.length + at), action));
    // Disconnect and Refresh name the link, which changes with each connect.
    for (const at of [1, 2]) {
        part(item, ROW_PARTS.length + at).dataset.handle = row.connectionHandle ?? '';
    }
}

function updateDevice(item: HTMLElement, device: FoundDevice): void {
    setText(part(item, 0), device.label);
    const button = part(item, 1) as HTMLButtonElement;
    button.setAttribute('aria-label', `Connect to ${device.label}`);
    button.disabled = !device.canConnect;
}

export class DocumentConnectorView implements ConnectorView {
    private readonly elements: Elements;
    private actionListener: ((action: ConnectorAction) => void) | null = null;

    private readonly clickHandler = (event: Event): void => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest('button[data-action]');
        if (!(button instanceof HTMLButtonElement)) return;
        const action = ACTIONS.get(button.dataset.action ?? '');
        if (action !== undefined) this.actionListener?.(action(button.dataset.handle ?? ''));
    };

    constructor(private readonly document: Document) {
        this.elements = Object.fromEntries(
            Object.entries(IDS).map(([name, id]) => [name, requireElement(document, id)]),
        ) as Elements;
        for (const [name, action] of FIXED_ACTIONS) this.elements[name].dataset.action = action;
        document.addEventListener('click', this.clickHandler);
    }

    onAction(listener: (action: ConnectorAction) => void): () => void {
        this.actionListener = listener;
        return () => {
            if (this.actionListener === listener) this.actionListener = null;
        };
    }

    render(view: ConnectorViewModel): void {
        this.renderHeader(view);
        this.renderMessages(view);
        this.renderCodes(view);
        this.renderPhones(view);
        this.renderSearch(view);
        this.renderPairing(view);
        this.renderBridge(view);
        this.renderDiagnostics(view);
    }

    dispose(): void {
        this.document.removeEventListener('click', this.clickHandler);
        this.actionListener = null;
    }

    private renderHeader(view: ConnectorViewModel): void {
        const { status, hostStatus, hostGuidance, guidanceText, bridgeLink } = this.elements;
        setText(status, view.statusText);
        status.dataset.phase = view.phase;
        setText(hostStatus, view.hostStatusText);
        setText(guidanceText, view.guidance?.message ?? '');
        hostGuidance.hidden = view.guidance === null;
        bridgeLink.hidden = view.guidance?.installLink !== true;
    }

    private renderMessages(view: ConnectorViewModel): void {
        const { errorBanner, pageNotice, resetPanel, resetText, reset } = this.elements;
        optionalText(errorBanner, view.error?.message ?? null);
        optionalText(pageNotice, view.notice);
        resetPanel.hidden = view.reset === null;
        setText(resetText, view.reset?.text ?? '');
        setText(reset, view.reset?.actionLabel ?? '');
    }

    private renderCodes(view: ConnectorViewModel): void {
        updateKeyedList(this.elements.codeList, view.codeCards, {
            key: (card) => card.key,
            create: (card) =>
                listItem(this.document, CARD_PARTS, [
                    actionButton(this.document, 'copy_code', 'Copy', card.key),
                ]),
            update: updateCard,
        });
        this.elements.codesEmpty.hidden = !view.codesLoaded || view.codeCards.length > 0;
    }

    private renderPhones(view: ConnectorViewModel): void {
        updateKeyedList(this.elements.phoneList, view.phones, {
            key: (row) => row.peerId,
            create: (row) => createRow(this.document, row),
            update: updateRow,
        });
        this.elements.phonesEmpty.hidden = view.phones.length > 0;
        const pairing = view.pairing.step !== 'closed';
        (this.elements.pair as HTMLButtonElement).disabled = !view.controls.ble || pairing;
    }

    /** The search for a phone, and the first step of a pairing. */
    private renderSearch(view: ConnectorViewModel): void {
        const { searchPanel, searchHeading, scanStatus, deviceList } = this.elements;
        const { step } = view.pairing;
        searchPanel.hidden = !view.search.open || (step !== 'closed' && step !== 'choose');
        setText(searchHeading, view.search.title);
        setText(scanStatus, view.search.text);
        updateKeyedList(deviceList, view.search.devices, {
            key: (device) => device.handle,
            create: (device) =>
                listItem(
                    this.document,
                    ['name'],
                    [actionButton(this.document, 'connect', 'Connect', device.handle)],
                ),
            update: updateDevice,
        });
        setControl(this.elements.search, {
            ...view.controls.search,
            label: view.controls.search.enabled ? 'Search again' : view.controls.search.label,
        });
        setControl(this.elements.stopScan, view.controls.stopScan);
        const scan = view.controls.stopScan.visible ? view.scanHandle : null;
        this.elements.stopScan.dataset.handle = scan ?? '';
    }

    private renderPairing(view: ConnectorViewModel): void {
        const { pairingPanel, pairingHeading, pairingText, pairingForm } = this.elements;
        const { step } = view.pairing;
        pairingPanel.hidden = step === 'closed' || step === 'choose';
        setText(pairingHeading, view.search.title);
        setText(pairingText, view.search.text);
        pairingForm.hidden = step !== 'code';
        this.elements.pairingRetry.hidden = step !== 'failed';
        const done = step === 'paired' || step === 'failed';
        setText(this.elements.pairingClose, done ? 'Close' : 'Cancel');
    }

    private renderBridge(view: ConnectorViewModel): void {
        const { reconnect, shutdown, reconnectStatus } = this.elements;
        setControl(reconnect, view.controls.reconnect);
        setControl(shutdown, view.controls.shutdown);
        optionalText(reconnectStatus, view.reconnectStatusText);
    }

    private renderDiagnostics(view: ConnectorViewModel): void {
        const summary = this.elements.diagnostics.querySelector('summary');
        if (summary !== null) setText(summary, `Diagnostics (${UI_HISTORY_NOTE})`);
        const rows = view.diagnostics.map((entry) => {
            const item = this.document.createElement('li');
            item.textContent = entry.text;
            return item;
        });
        this.elements.diagnosticsList.replaceChildren(...rows);
    }
}

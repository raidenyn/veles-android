// The connector page in the DOM. Every text is written as text; no list is rebuilt.

import type { ConnectorAction, ConnectorView } from '../connector';
import { AGAIN, Announcer } from './announcer';
import type { CodeCard } from './code-cards';
import { Dialogs } from './dialogs';
import { focusInList, restoreListFocus } from './focus';
import { setText, updateKeyedList } from './keyed-list';
import { PanelFocus } from './panel-focus';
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
    ['set_automatic_copy', (arg) => ({ type: 'set_automatic_copy', on: arg === 'on' })],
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
    codesHeading: 'codes-heading',
    codeList: 'code-list',
    codesEmpty: 'codes-empty',
    copyState: 'copy-state',
    copyResult: 'copy-result',
    copyButton: 'copy-button',
    phonesHeading: 'phones-heading',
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
    pairingInput: 'pairing-input',
    pairingRetry: 'pairing-retry',
    pairingClose: 'pairing-close',
    reconnect: 'reconnect-button',
    reconnectStatus: 'reconnect-status',
    shutdown: 'shutdown-button',
    diagnostics: 'diagnostics',
    diagnosticsList: 'diagnostics-list',
    announcer: 'announcer',
    removeDialog: 'remove-dialog',
    removeText: 'remove-text',
    removeConfirm: 'remove-confirm',
    removeCancel: 'remove-cancel',
    resetDialog: 'reset-dialog',
    resetConfirm: 'reset-confirm',
    resetCancel: 'reset-cancel',
} as const;

type Elements = Record<keyof typeof IDS, HTMLElement>;

/** The buttons of the page that always carry the same action. */
const FIXED_ACTIONS: readonly (readonly [keyof typeof IDS, string])[] = [
    ['reset', 'ask_reset'],
    ['copyButton', 'set_automatic_copy'],
    ['pair', 'open_pairing'],
    ['search', 'search'],
    ['stopScan', 'stop_scan'],
    ['closeSearch', 'close_search'],
    ['pairingRetry', 'open_pairing'],
    ['pairingClose', 'close_pairing'],
    ['reconnect', 'retry'],
    ['shutdown', 'shutdown'],
    ['removeConfirm', 'confirm_remove'],
    ['removeCancel', 'cancel_remove'],
    ['resetConfirm', 'confirm_reset'],
    ['resetCancel', 'cancel_reset'],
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

/** What the page does with a device of a search by itself. */
const TRIAL_TEXT: Readonly<Record<NonNullable<FoundDevice['trial']>, string>> = {
    trying: 'Trying…',
    next: 'Next',
    failed: 'Did not connect',
};

function updateDevice(item: HTMLElement, device: FoundDevice): void {
    setText(part(item, 0), device.label);
    optionalText(part(item, 1), device.trial === null ? null : TRIAL_TEXT[device.trial]);
    const button = part(item, 2) as HTMLButtonElement;
    button.setAttribute('aria-label', `Connect to ${device.label}`);
    button.disabled = !device.canConnect;
}

/** Two lines can read the same: the count of the same text so far tells them apart. */
function keyedByText(rows: readonly { text: string }[]): { key: string; text: string }[] {
    const seen = new Map<string, number>();
    return rows.map(({ text }) => {
        const count = seen.get(text) ?? 0;
        seen.set(text, count + 1);
        return { key: `${count} ${text}`, text };
    });
}

export class DocumentConnectorView implements ConnectorView {
    private readonly elements: Elements;
    private actionListener: ((action: ConnectorAction) => void) | null = null;
    private codeListener: ((code: string) => void) | null = null;
    private readonly announcer = new Announcer();
    private readonly dialogs: Dialogs;
    private readonly panelFocus: PanelFocus;

    private readonly clickHandler = (event: Event): void => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest('button[data-action]');
        if (!(button instanceof HTMLButtonElement)) return;
        this.press(button);
    };

    private readonly submitHandler = (event: Event): void => {
        if ((event.target as unknown) !== this.elements.pairingForm) return;
        event.preventDefault();
        const code = this.input.value;
        this.input.value = '';
        this.codeListener?.(code);
    };

    constructor(private readonly document: Document) {
        this.elements = Object.fromEntries(
            Object.entries(IDS).map(([name, id]) => [name, requireElement(document, id)]),
        ) as Elements;
        for (const [name, action] of FIXED_ACTIONS) this.elements[name].dataset.action = action;
        this.dialogs = new Dialogs(this.elements);
        this.panelFocus = new PanelFocus(document, this.elements);
        document.addEventListener('click', this.clickHandler);
        document.addEventListener('submit', this.submitHandler);
    }

    private get input(): HTMLInputElement {
        return this.elements.pairingInput as HTMLInputElement;
    }

    private press(button: HTMLButtonElement): void {
        const name = button.dataset.action ?? '';
        const arg = button.dataset.handle ?? '';
        if (name === 'close_pairing') this.input.value = '';
        this.panelFocus.press(button);
        const action = ACTIONS.get(name)?.(arg) ?? this.dialogs.press(name, arg);
        if (action !== null) this.actionListener?.(action);
    }

    onPairingCode(listener: (code: string) => void): () => void {
        this.codeListener = listener;
        return () => {
            if (this.codeListener === listener) this.codeListener = null;
        };
    }

    onAction(listener: (action: ConnectorAction) => void): () => void {
        this.actionListener = listener;
        return () => {
            if (this.actionListener === listener) this.actionListener = null;
        };
    }

    render(view: ConnectorViewModel): void {
        const { codeList, codesHeading, phoneList, phonesHeading } = this.elements;
        const focused = focusInList(this.document.activeElement, [
            { list: codeList, heading: codesHeading },
            { list: phoneList, heading: phonesHeading },
        ]);
        this.panelFocus.note();
        this.renderParts(view);
        restoreListFocus(this.document, focused);
        this.panelFocus.apply(view);
        this.dialogs.render(view);
        const announcement = this.announcer.next(view);
        if (announcement !== null) setText(this.elements.announcer, announcement);
    }

    private renderParts(view: ConnectorViewModel): void {
        this.renderHeader(view);
        this.renderMessages(view);
        this.renderCodes(view);
        this.renderAutomaticCopy(view);
        this.renderPhones(view);
        this.renderSearch(view);
        this.renderPairing(view);
        this.renderBridge(view);
        this.renderDiagnostics(view);
    }

    dispose(): void {
        this.document.removeEventListener('click', this.clickHandler);
        this.document.removeEventListener('submit', this.submitHandler);
        this.input.value = '';
        this.actionListener = null;
        this.codeListener = null;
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

    private renderAutomaticCopy(view: ConnectorViewModel): void {
        const { copyState, copyResult, copyButton } = this.elements;
        const panel = view.automaticCopy;
        setText(copyState, panel.stateText);
        // Every other result ends in a space, so that equal words are read again.
        const again = panel.attempt !== null && panel.attempt % 2 === 0 ? AGAIN : '';
        setText(copyResult, `${panel.resultText ?? ''}${again}`);
        copyResult.className = panel.failed ? 'failed' : '';
        setText(copyButton, panel.buttonLabel);
        (copyButton as HTMLButtonElement).disabled = !panel.buttonEnabled;
        copyButton.dataset.handle = panel.turnOn ? 'on' : 'off';
        if (this.document.title !== view.title) this.document.title = view.title;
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
                    ['name', 'muted'],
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
        this.markInput(view.pairing.step === 'code' && view.pairing.invalid);
        if (step !== 'code') this.input.value = '';
        this.elements.pairingRetry.hidden = step !== 'failed';
        const done = step === 'paired' || step === 'failed';
        setText(this.elements.pairingClose, done ? 'Close' : 'Cancel');
    }

    private markInput(invalid: boolean): void {
        const marks = { 'aria-invalid': 'true', 'aria-describedby': IDS.pairingText };
        for (const [name, value] of Object.entries(marks)) {
            if (invalid) this.input.setAttribute(name, value);
            else this.input.removeAttribute(name);
        }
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
        updateKeyedList(this.elements.diagnosticsList, keyedByText(view.diagnostics), {
            key: (entry) => entry.key,
            create: () => this.document.createElement('li'),
            update: (item, entry) => setText(item, entry.text),
        });
    }
}

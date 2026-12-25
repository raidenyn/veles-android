// The two questions before something is deleted. Closing a dialog in any way sends nothing.

import type { ConnectorAction } from '../connector';
import { setText } from './keyed-list';
import type { PhoneRow } from './phones';
import type { ConnectorViewModel } from './view-model';

export interface DialogElements {
    removeDialog: HTMLElement;
    removeText: HTMLElement;
    resetDialog: HTMLElement;
}

function show(dialog: HTMLElement): void {
    const modal = dialog as HTMLDialogElement;
    if (!modal.open) modal.showModal();
}

function close(dialog: HTMLElement): void {
    const modal = dialog as HTMLDialogElement;
    if (modal.open) modal.close();
}

export class Dialogs {
    private rows: readonly PhoneRow[] = [];
    private removing: string | null = null;

    constructor(private readonly elements: DialogElements) {}

    render(view: ConnectorViewModel): void {
        this.rows = view.phones;
        if (!this.rows.some((row) => row.peerId === this.removing)) {
            close(this.elements.removeDialog);
        }
        if (view.reset === null) close(this.elements.resetDialog);
    }

    /** The action to send for a button of a dialog or one that opens it. */
    press(button: string, peerId: string): ConnectorAction | null {
        const { removeDialog, resetDialog } = this.elements;
        switch (button) {
            case 'ask_remove':
                this.askRemove(peerId);
                return null;
            case 'ask_reset':
                show(resetDialog);
                return null;
            case 'confirm_remove':
                return this.confirm(removeDialog, {
                    type: 'remove_phone',
                    peerId: this.removing ?? '',
                });
            case 'confirm_reset':
                return this.confirm(resetDialog, { type: 'reset_pairing' });
            case 'cancel_remove':
                close(removeDialog);
                return null;
            case 'cancel_reset':
                close(resetDialog);
                return null;
            default:
                return null;
        }
    }

    private askRemove(peerId: string): void {
        const row = this.rows.find((candidate) => candidate.peerId === peerId);
        if (row === undefined) return;
        this.removing = peerId;
        const name = row.showFingerprint ? `${row.name} (${row.fingerprint})` : row.name;
        setText(
            this.elements.removeText,
            `Remove ${name}? This computer forgets the phone and its codes.`,
        );
        show(this.elements.removeDialog);
    }

    /** Only an open dialog confirms, so a second press sends nothing. */
    private confirm(dialog: HTMLElement, action: ConnectorAction): ConnectorAction | null {
        if (!(dialog as HTMLDialogElement).open) return null;
        close(dialog);
        return action;
    }
}

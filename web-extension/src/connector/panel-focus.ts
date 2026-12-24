// The focus of the search and pairing panels: it enters a panel that the user opened and goes
// back to where it came from.

import type { ConnectorViewModel } from './view-model';
import { usable } from './focus';

export interface PanelElements {
    searchPanel: HTMLElement;
    searchHeading: HTMLElement;
    pairingPanel: HTMLElement;
    pairingHeading: HTMLElement;
    pairingInput: HTMLElement;
    phonesHeading: HTMLElement;
}

function openPanel(view: ConnectorViewModel): 'closed' | 'user' | 'own' {
    if (view.pairing.step !== 'closed') return 'user';
    if (!view.search.open) return 'closed';
    return view.search.byUser ? 'user' : 'own';
}

export class PanelFocus {
    /** The last button that was pressed; the next panel returns to it. */
    private pressed: HTMLElement | null = null;
    private opener: HTMLElement | null = null;
    private entered = false;
    private codeStep: string | null = null;

    constructor(
        private readonly document: Document,
        private readonly elements: PanelElements,
    ) {}

    press(button: HTMLElement): void {
        this.pressed = button;
    }

    apply(view: ConnectorViewModel): void {
        const panel = openPanel(view);
        if (panel === 'closed') this.leave();
        else if (panel === 'user') this.stay(view);
    }

    private stay(view: ConnectorViewModel): void {
        const { pairing } = view;
        const codeStep = pairing.step === 'code' ? `code ${pairing.invalid}` : null;
        const asks = codeStep !== null && codeStep !== this.codeStep;
        this.codeStep = codeStep;
        if (!this.entered) {
            this.entered = true;
            this.opener = this.pressed;
            this.focusPanel(view);
        } else if (asks || this.lostInPanel()) {
            this.focusPanel(view);
        }
    }

    private focusPanel(view: ConnectorViewModel): void {
        const { pairingPanel, pairingHeading, searchHeading, pairingInput } = this.elements;
        if (view.pairing.step === 'code') pairingInput.focus();
        else if (pairingPanel.hidden) searchHeading.focus();
        else pairingHeading.focus();
    }

    private inPanel(element: Element): boolean {
        const { searchPanel, pairingPanel } = this.elements;
        return searchPanel.contains(element) || pairingPanel.contains(element);
    }

    /** The focused element of a panel is gone, hidden or disabled. */
    private lostInPanel(): boolean {
        const active = this.document.activeElement as HTMLElement | null;
        if (active === null || active === this.document.body) return true;
        return this.inPanel(active) && !usable(active);
    }

    private leave(): void {
        if (!this.entered) return;
        this.entered = false;
        this.codeStep = null;
        const active = this.document.activeElement;
        const outside = active !== null && active !== this.document.body && !this.inPanel(active);
        const { opener } = this;
        this.opener = null;
        if (outside) return;
        if (opener !== null && usable(opener)) opener.focus();
        else this.elements.phonesHeading.focus();
    }
}

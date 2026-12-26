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
    /** The panel that the focus entered, else null. */
    private entered: 'pairing' | 'search' | null = null;
    /** The focus was in a panel before the update; only then may an update move it. */
    private held = false;
    private codeStep: string | null = null;

    constructor(
        private readonly document: Document,
        private readonly elements: PanelElements,
    ) {}

    press(button: HTMLElement): void {
        this.pressed = button;
    }

    /** Called before the page changes. */
    note(): void {
        const active = this.document.activeElement;
        this.held = active !== null && this.inPanel(active);
    }

    apply(view: ConnectorViewModel): void {
        const panel = openPanel(view);
        if (panel === 'closed') this.leave();
        else if (panel === 'user') this.stay(view);
        else if (this.held && this.lost()) this.focusPanel(view);
    }

    private stay(view: ConnectorViewModel): void {
        const { pairing } = view;
        const codeStep = pairing.step === 'code' ? `code ${pairing.invalid}` : null;
        const asks = codeStep !== null && codeStep !== this.codeStep;
        this.codeStep = codeStep;
        const panel = view.search.phone === null ? 'pairing' : 'search';
        // A phone's search that takes the place of the pairing panel is a new panel.
        if (this.entered === null || (this.entered === 'pairing' && panel === 'search')) {
            this.entered = panel;
            this.opener = this.pressed;
            this.focusPanel(view);
        } else if (asks || (this.held && this.lost())) {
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

    /** The focused element is gone, or it is one of a panel that is hidden or disabled. */
    private lost(): boolean {
        const active = this.document.activeElement as HTMLElement | null;
        if (active === null || active === this.document.body) return true;
        return this.inPanel(active) && !usable(active);
    }

    private leave(): void {
        const { opener } = this;
        this.opener = null;
        this.entered = null;
        this.codeStep = null;
        if (!this.held || !this.lost()) return;
        if (opener !== null && usable(opener)) opener.focus();
        else this.elements.phonesHeading.focus();
    }
}

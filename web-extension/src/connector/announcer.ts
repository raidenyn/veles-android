// What the one status line says. A code is never part of it: a screen reader speaks aloud.

import type { CodeCard } from './code-cards';
import { STATE_TEXTS } from './copy-panel';
import type { ConnectorViewModel } from './view-model';

/** Appended to every other equal text, so that the line changes and is read again. */
export const AGAIN = '\u00a0';

function newCodeTexts(cards: readonly CodeCard[]): string[] {
    const counts = new Map<string, number>();
    for (const card of cards) counts.set(card.phone, (counts.get(card.phone) ?? 0) + 1);
    return [...counts].map(
        ([phone, count]) => `${count} new code${count === 1 ? '' : 's'} from ${phone}`,
    );
}

/** Text for the one status line, or null when nothing is new. The first model with `codesLoaded` is the baseline and announces no code. */
export class Announcer {
    private seen: Set<string> | null = null;
    private searching: string | null = null;
    private copy: string | null = null;
    private automatic: string | null = null;
    private panel: string | null = null;
    private last: string | null = null;

    next(view: ConnectorViewModel): string | null {
        const texts = [
            ...newCodeTexts(this.newCards(view)),
            ...this.openedSearch(view),
            ...this.copyResult(view),
            ...this.automaticState(view),
            ...this.panelText(view),
        ];
        if (texts.length === 0) return null;
        const text = texts.join('. ');
        this.last = text === this.last ? `${text}${AGAIN}` : text;
        return this.last;
    }

    private newCards(view: ConnectorViewModel): CodeCard[] {
        if (!view.codesLoaded) return [];
        const seen = this.seen;
        if (seen === null) {
            this.seen = new Set(view.codeCards.map((card) => card.key));
            return [];
        }
        const fresh = view.codeCards.filter((card) => !seen.has(card.key));
        for (const card of fresh) seen.add(card.key);
        return fresh;
    }

    private copyResult(view: ConnectorViewModel): string[] {
        const card = view.codeCards.find((each) => each.copyResult != null);
        const current = card === undefined ? null : `${card.key} ${card.copyResult}`;
        const changed = current !== null && current !== this.copy;
        this.copy = current;
        return changed && card?.copyResult != null ? [card.copyResult] : [];
    }

    /** A changed state of automatic copy; what the load found is not a change. */
    private automaticState(view: ConnectorViewModel): string[] {
        const before = this.automatic;
        const current = view.automaticCopy.stateText;
        this.automatic = current;
        const changed = before !== null && before !== STATE_TEXTS.loading && before !== current;
        return changed ? [current] : [];
    }

    /** What a panel that the user opened says now: the steps of a search or a pairing. */
    private panelText(view: ConnectorViewModel): string[] {
        const { open, byUser, text } = view.search;
        const current = open && byUser && text ? text : null;
        const changed = current !== null && current !== this.panel;
        this.panel = current;
        return changed ? [current] : [];
    }

    /** The search that opened by itself since the last model. */
    private openedSearch(view: ConnectorViewModel): string[] {
        const { open, byUser, phone } = view.search;
        const current = open && !byUser ? phone : null;
        const opened = current !== null && current !== this.searching;
        this.searching = current;
        return opened ? [`Searching for ${current}`] : [];
    }
}

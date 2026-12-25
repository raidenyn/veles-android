// Where the keyboard focus goes when the page changes under it.

/** True when the element is in the page, shown and enabled. */
export function usable(element: HTMLElement): boolean {
    if (!element.isConnected || (element as HTMLButtonElement).disabled) return false;
    for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
        if (node.hidden) return false;
    }
    return true;
}

export interface ListFocus {
    list: HTMLElement;
    heading: HTMLElement;
}

interface Focused {
    element: HTMLElement;
    row: HTMLElement;
    buttons: HTMLElement[];
    heading: HTMLElement;
}

/** The focused button of a list, with what is needed to replace it after an update. */
export function focusInList(active: Element | null, lists: readonly ListFocus[]): Focused | null {
    const element = active as HTMLElement | null;
    if (element === null) return null;
    for (const { list, heading } of lists) {
        const row = (Array.from(list.children) as HTMLElement[]).find((item) =>
            item.contains(element),
        );
        if (row === undefined) continue;
        const buttons = (Array.from(row.children) as HTMLElement[]).filter(
            (child) => child.dataset.action !== undefined,
        );
        return { element, row, buttons, heading };
    }
    return null;
}

/** The button itself, else the next one of its row that works, else the heading. */
export function restoreListFocus(document: Document, focused: Focused | null): void {
    if (focused === null) return;
    const { element, row, buttons, heading } = focused;
    const at = buttons.indexOf(element);
    const candidates = [...buttons.slice(at), ...buttons.slice(0, at)];
    const target = row.isConnected ? candidates.find(usable) : undefined;
    const next = target ?? heading;
    if (document.activeElement !== next) next.focus();
}

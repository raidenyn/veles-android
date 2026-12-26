// What the driver runs inside the connector page. Each function is self-contained, because
// Playwright sends its source to the page.

/** The visible text without codes and development panels, and the names that it must not store. */
export function readShown(): { text: string; names: string[] } {
    const all = (selector: string): string[] =>
        [...document.querySelectorAll<HTMLElement>(selector)].map((element) => element.innerText);
    let text = document.body.innerText;
    for (const hidden of all('#code-list, [data-testid^="veles-"]')) {
        if (hidden !== '') text = text.replace(hidden, '[hidden]');
    }
    const names = all('#phone-list li > :nth-child(-n+2), #device-list li > :first-child');
    return { text, names };
}

/** Overwrites the names and long ids of the page, and returns what puts them back. */
export function hideTexts(secrets: string[]): () => void {
    const changed: [Node, string][] = [];
    const longestFirst = [...secrets].sort((a, b) => b.length - a.length);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const before = node.textContent ?? '';
        let after = before.replace(/[0-9a-f]{32,}/gi, '[hex]');
        for (const secret of longestFirst) after = after.replaceAll(secret, '[redacted]');
        if (after === before) continue;
        changed.push([node, before]);
        node.textContent = after;
    }
    return () => {
        for (const [node, before] of changed) node.textContent = before;
    };
}

/**
 * False when the page wrote a name or a long id again after `hideTexts`, outside the parts that the
 * picture covers anyway.
 */
export function shownIsHidden(secrets: string[], covered = ''): boolean {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (covered !== '' && node.parentElement?.closest(covered)) continue;
        const text = node.textContent ?? '';
        if (/[0-9a-f]{32,}/i.test(text)) return false;
        if (secrets.some((secret) => text.includes(secret))) return false;
    }
    return true;
}

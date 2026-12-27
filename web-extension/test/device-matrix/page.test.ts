import { afterEach, describe, expect, it, vi } from 'vitest';

import { hideTexts, readShown, shownIsHidden } from './page';

afterEach(() => vi.unstubAllGlobals());

/** A document with a body of text nodes and elements that a selector names. */
function fakeDocument(body: string, matches: Record<string, string[]>) {
    const nodes = [{ textContent: body }];
    const document = {
        body: {
            get innerText() {
                return nodes.map((node) => node.textContent).join('\n');
            },
        },
        querySelectorAll: (selector: string) =>
            (matches[selector] ?? []).map((innerText) => ({ innerText })),
        createTreeWalker: () => {
            let at = 0;
            return { nextNode: () => nodes[at++] ?? null };
        },
    };
    vi.stubGlobal('document', document);
    vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 });
    return nodes;
}

describe('device-matrix page reading', () => {
    it('leaves out the codes and the development panels', () => {
        fakeDocument('Ready\\nmy codes 123456\\nmarker 999999 · event 1', {
            '#code-list, [data-testid^="veles-"]': ['my codes 123456', 'marker 999999 · event 1'],
        });

        expect(readShown().text).toBe('Ready\\n[hidden]\\n[hidden]');
    });

    it('overwrites names and long ids, and puts them back', () => {
        const nodes = fakeDocument(`Reach Phone A ${'a1'.repeat(16)}`, {});

        const restore = hideTexts(['Phone A']);

        expect(nodes[0].textContent).toBe('Reach [redacted] [hex]');
        expect(shownIsHidden(['Phone A'])).toBe(true);
        restore();
        expect(nodes[0].textContent).toContain('Phone A');
    });

    it('does not look where the picture is covered anyway', () => {
        const nodes = fakeDocument('Peer Phone A', {});
        Object.assign(nodes[0], { parentElement: { closest: () => ({}) } });

        expect(shownIsHidden(['Phone A'], '#covered')).toBe(true);
    });

    it('sees a name that the page wrote again', () => {
        const nodes = fakeDocument('Reach Phone A', {});
        hideTexts(['Phone A']);

        nodes[0].textContent = 'Reach Phone A';

        expect(shownIsHidden(['Phone A'])).toBe(false);
    });
});

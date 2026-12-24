import { afterEach, describe, expect, it, vi } from 'vitest';

import { setText, updateKeyedList } from '../../src/connector/keyed-list';
import { fakeDocument, type FakeDocument, type FakeElement } from './fake-dom';

interface Item {
    id: string;
    text: string;
}

afterEach(() => vi.unstubAllGlobals());

function setup() {
    const document = fakeDocument();
    const list = document.getElementById('list');
    const update = (items: Item[]): void => {
        updateKeyedList(list as unknown as HTMLElement, items, {
            key: (item) => item.id,
            create: () => document.createElement('li') as unknown as HTMLElement,
            update: (node, item) => setText(node, item.text),
        });
    };
    return { document: document as FakeDocument, list, update };
}

const item = (id: string, text = id): Item => ({ id, text });
const texts = (list: FakeElement): string[] => list.children.map((child) => child.textContent);

describe('keyed list', () => {
    it('keeps the node of a key through an update, an insertion and a removal', () => {
        const { list, update } = setup();
        update([item('a'), item('b')]);
        const [, b] = list.children;

        update([item('a'), item('b', 'B')]);
        expect(list.children[1]).toBe(b);
        expect(b.textContent).toBe('B');

        update([item('new'), item('a'), item('b', 'B')]);
        expect(list.children[2]).toBe(b);

        update([item('b', 'B')]);
        expect(list.children).toEqual([b]);
    });

    it('writes no text that did not change and moves no node while the order stays', () => {
        const { list, update } = setup();
        update([item('a'), item('b')]);
        const insert = vi.spyOn(list, 'insertBefore');
        const writes = list.children.map((child) => child.textWrites);

        update([item('a'), item('b')]);
        expect(list.children.map((child) => child.textWrites)).toEqual(writes);
        update([item('b')]);
        expect(insert).not.toHaveBeenCalled();
    });

    it('puts the nodes in a new order', () => {
        const { list, update } = setup();
        update([item('a'), item('b'), item('c')]);
        const nodes = [...list.children];

        update([item('c'), item('a'), item('b')]);
        expect(texts(list)).toEqual(['c', 'a', 'b']);
        expect(list.children).toEqual([nodes[2], nodes[0], nodes[1]]);
    });
});

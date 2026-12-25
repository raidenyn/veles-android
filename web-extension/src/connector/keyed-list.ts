// Lists that update in place: a node stays while its key stays, so focus and a text selection
// survive an update.

/** Writes only when the text differs: a rewrite would drop a selection. */
export function setText(node: Node, text: string): void {
    if (node.textContent !== text) node.textContent = text;
}

export interface KeyedSpec<T> {
    key(item: T): string;
    create(item: T): HTMLElement;
    update(node: HTMLElement, item: T): void;
}

/** Keeps the node of a key that stays, and never moves one while the order is the same. */
export function updateKeyedList<T>(
    list: HTMLElement,
    items: readonly T[],
    spec: KeyedSpec<T>,
): void {
    const existing = new Map(
        (Array.from(list.children) as HTMLElement[]).map((node) => [node.dataset.key, node]),
    );
    const wanted = items.map((item) => {
        const key = spec.key(item);
        let node = existing.get(key);
        if (node === undefined) {
            node = spec.create(item);
            node.dataset.key = key;
        }
        existing.delete(key);
        spec.update(node, item);
        return node;
    });
    for (const gone of existing.values()) gone.remove();
    wanted.forEach((node, at) => {
        if (list.children[at] !== node) list.insertBefore(node, list.children[at] ?? null);
    });
}

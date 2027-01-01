// The few DOM members the connector page touches, with no HTML parser at all. A view that
// wrote markup would have nowhere to put it.

import { vi } from 'vitest';

export class FakeElement {
    readonly dataset: Record<string, string> = {};
    readonly attributes = new Map<string, string>();
    children: FakeElement[] = [];
    parent: FakeElement | null = null;
    hidden = false;
    disabled = false;
    className = '';
    value = '';
    id = '';
    /** A `<dialog>` that is shown. */
    open = false;
    /** How often the text was written. */
    textWrites = 0;
    private text = '';

    private readonly clicks: (() => void)[] = [];

    constructor(
        readonly tagName: string,
        private readonly owner?: FakeDocument,
    ) {}

    addEventListener(_type: 'click', listener: () => void): void {
        this.clicks.push(listener);
    }

    /** Runs the listeners of the element itself; the page's own are the document's. */
    click(): void {
        for (const listener of this.clicks) listener();
    }

    get textContent(): string {
        return this.text;
    }

    set textContent(text: string) {
        this.textWrites += 1;
        this.text = text;
        this.children = [];
    }

    append(...nodes: FakeElement[]): void {
        for (const node of nodes) this.insertBefore(node, null);
    }

    insertBefore(node: FakeElement, before: FakeElement | null): void {
        node.remove();
        const at = before === null ? this.children.length : this.children.indexOf(before);
        this.children.splice(at, 0, node);
        node.parent = this;
    }

    remove(): void {
        if (this.parent === null) return;
        // As in a browser, a node that leaves the tree loses the focus, also when it moves.
        const active = this.owner?.activeElement;
        if (active && this.owner && this.contains(active)) this.owner.activeElement = null;
        this.parent.children = this.parent.children.filter((child) => child !== this);
        this.parent = null;
    }

    replaceChildren(...nodes: FakeElement[]): void {
        for (const child of [...this.children]) child.remove();
        this.append(...nodes);
    }

    setAttribute(name: string, value: string): void {
        this.attributes.set(name, value);
    }

    getAttribute(name: string): string | null {
        return this.attributes.get(name) ?? null;
    }

    removeAttribute(name: string): void {
        this.attributes.delete(name);
    }

    get parentElement(): FakeElement | null {
        return this.parent;
    }

    /** In the page: under an element that the document holds by its id. */
    get isConnected(): boolean {
        return this.parent?.isConnected ?? this.owner?.elements.get(this.id) === this;
    }

    /** Only the selector the page uses: the element that carries an action. */
    closest(): FakeElement | null {
        if (this.dataset.action !== undefined) return this;
        return this.parent?.closest() ?? null;
    }

    querySelector(tagName: string): FakeElement | null {
        return this.all().find((element) => element.tagName === tagName) ?? null;
    }

    contains(node: FakeElement): boolean {
        return this.all().includes(node);
    }

    focus(): void {
        if (this.disabled || !this.shown) return;
        if (this.owner !== undefined) this.owner.activeElement = this;
    }

    showModal(): void {
        this.open = true;
    }

    close(): void {
        this.open = false;
    }

    all(): FakeElement[] {
        return [this, ...this.children.flatMap((child) => child.all())];
    }

    /** True when neither the element nor one around it is hidden. */
    get shown(): boolean {
        return !this.hidden && (this.parent?.shown ?? true);
    }
}

export class FakeDocument {
    readonly created: string[] = [];
    readonly elements = new Map<string, FakeElement>();
    readonly listeners = new Map<string, (event: unknown) => void>();
    activeElement: FakeElement | null = null;
    hidden = false;
    title = '';

    getElementById(id: string): FakeElement {
        const element = this.elements.get(id) ?? new FakeElement('div', this);
        element.id = id;
        this.elements.set(id, element);
        return element;
    }

    createElement(tagName: string): FakeElement {
        this.created.push(tagName);
        return new FakeElement(tagName, this);
    }

    addEventListener(name: string, listener: (event: unknown) => void): void {
        this.listeners.set(name, listener);
    }

    removeEventListener(name: string): void {
        this.listeners.delete(name);
    }

    /** A pointer or key press: a button takes the focus before its listeners run. */
    click(target: FakeElement): void {
        target.focus();
        this.listeners.get('click')?.({ target });
    }

    submit(form: FakeElement): void {
        this.listeners.get('submit')?.({ target: form, preventDefault: () => undefined });
    }

    /** The texts that are written under an element. */
    texts(id: string): string[] {
        return this.getElementById(id)
            .all()
            .map((element) => element.textContent)
            .filter((text) => text !== '');
    }

    /** The first element under `id` with this text. */
    find(id: string, text: string): FakeElement {
        const found = this.getElementById(id)
            .all()
            .find((element) => element.textContent === text);
        if (found === undefined) throw new Error(`no "${text}" under #${id}`);
        return found;
    }
}

/** Call `vi.unstubAllGlobals()` after the test. */
export function fakeDocument(): FakeDocument {
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLButtonElement', FakeElement);
    return new FakeDocument();
}

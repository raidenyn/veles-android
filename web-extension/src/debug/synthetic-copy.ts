// The clipboard test of the diagnostics: it copies a fixed code, never anything from a record.
// Development builds only; a production build has neither this module nor its worker message.

export interface SyntheticCopyPorts {
    document: Document;
    token: string;
    onRecord(listener: () => void): () => void;
    ended(): boolean;
}

const COPY_FAILED = 'Copy failed. Transport remains connected; retry explicitly.';

async function copyOutcome(token: string): Promise<string> {
    try {
        const result: unknown = await chrome.runtime.sendMessage({
            type: 'veles.clipboard.copy',
            token,
            code: '012345',
        });
        const copied =
            typeof result === 'object' &&
            result !== null &&
            (result as { ok?: unknown }).ok === true;
        return copied ? 'Synthetic code copied.' : COPY_FAILED;
    } catch {
        return COPY_FAILED;
    }
}

function element<K extends keyof HTMLElementTagNameMap>(
    document: Document,
    tag: K,
    id: string,
    text: string,
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.id = id;
    node.textContent = text;
    return node;
}

/** Adds the two buttons and the status to the diagnostics section. */
function createControls(document: Document) {
    const button = (id: string, text: string): HTMLButtonElement => {
        const node = element(document, 'button', id, text);
        node.type = 'button';
        return node;
    };
    const copy = button('synthetic-copy-button', 'Copy synthetic code');
    const arm = button('synthetic-copy-arm', 'Arm one background copy');
    const status = element(document, 'p', 'synthetic-copy-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    document
        .getElementById('diagnostics')
        ?.append(
            element(document, 'h2', '', 'Synthetic clipboard test'),
            element(
                document,
                'p',
                '',
                'Copies only the fixed test code 012345, never raw record contents.',
            ),
            copy,
            arm,
            status,
        );
    return { copy, arm, status };
}

/** Creates the controls and wires them; returns the stop of the record listener. */
export function installSyntheticCopy(ports: SyntheticCopyPorts): () => void {
    const { document, token } = ports;
    const controls = createControls(document);
    let armed = false;
    let copying = false;
    const show = (text: string): void => {
        controls.status.textContent = text;
    };
    const copy = async (): Promise<void> => {
        if (ports.ended() || copying) return;
        copying = true;
        show('Copying synthetic test code…');
        const outcome = await copyOutcome(token);
        if (!ports.ended()) show(outcome);
        copying = false;
    };
    controls.copy.addEventListener('click', () => void copy());
    controls.arm.addEventListener('click', () => {
        if (ports.ended()) return;
        armed = true;
        show('Armed: next raw message copies synthetic code 012345 once.');
    });
    return ports.onRecord(() => {
        // Diagnostic only: never interpret or copy raw record bytes as OTP data.
        if (!armed || ports.ended()) return;
        armed = false;
        void copy();
    });
}

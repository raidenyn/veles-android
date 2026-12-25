// The clipboard test of the diagnostics: it copies a fixed code, never anything from a record.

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

/** Wires the two buttons; returns the stop of the record listener. */
export function wireSyntheticCopy(ports: SyntheticCopyPorts): () => void {
    const { document, token } = ports;
    const status = document.getElementById('synthetic-copy-status');
    let armed = false;
    let copying = false;
    const show = (text: string): void => {
        if (status) status.textContent = text;
    };
    const copy = async (): Promise<void> => {
        if (ports.ended() || copying) return;
        copying = true;
        show('Copying synthetic test code…');
        const outcome = await copyOutcome(token);
        if (!ports.ended()) show(outcome);
        copying = false;
    };
    document.getElementById('synthetic-copy-button')?.addEventListener('click', () => void copy());
    document.getElementById('synthetic-copy-arm')?.addEventListener('click', () => {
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

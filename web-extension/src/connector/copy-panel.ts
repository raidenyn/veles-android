// What the automatic copy section of the page says. A result names the phone and never the code.

import type { AutomaticCopyResult, AutomaticCopyState } from './automatic-copy';
import { fullName, UNKNOWN_PHONE } from './code-cards';
import type { PhoneName } from './phones';

export const STATE_TEXTS: Record<AutomaticCopyState, string> = {
    loading: 'Reading the setting…',
    off: 'Automatic copy is off.',
    on: 'Automatic copy is on.',
};

export interface CopyPanel {
    stateText: string;
    buttonLabel: string;
    buttonEnabled: boolean;
    /** What the button asks for. */
    turnOn: boolean;
    resultText: string | null;
    failed: boolean;
    attempt: number | null;
}

function resultText(result: AutomaticCopyResult, names: ReadonlyMap<string, PhoneName>): string {
    const name = fullName(names.get(result.peerId) ?? UNKNOWN_PHONE);
    return result.outcome === 'copied'
        ? `The last code from ${name} was copied.`
        : `The last code from ${name} could not be copied. If it is still listed, copy it by hand.`;
}

export function copyPanel(
    state: AutomaticCopyState,
    result: AutomaticCopyResult | null,
    names: ReadonlyMap<string, PhoneName>,
): CopyPanel {
    const turnOn = state !== 'on';
    return {
        stateText: STATE_TEXTS[state],
        buttonLabel: turnOn ? 'Turn on automatic copy' : 'Turn off automatic copy',
        buttonEnabled: state !== 'loading',
        turnOn,
        resultText: result === null ? null : resultText(result, names),
        failed: result?.outcome === 'failed',
        attempt: result?.attempt ?? null,
    };
}

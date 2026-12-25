// One event of a `pull_events` body, as the phone encodes it.

export interface TestEvent {
    phoneId: string;
    /** The last byte of the event id. */
    n: number;
    code: string;
    merchant: string;
    lifetimeSeconds: number;
}

function hexBytes(text: string): number[] {
    return (text.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
}

function text(value: string): number[] {
    const bytes = [...new TextEncoder().encode(value)];
    return [0, bytes.length, ...bytes];
}

export function eventBytes(event: TestEvent): number[] {
    const { phoneId, n, code, merchant, lifetimeSeconds } = event;
    return [
        ...hexBytes(phoneId),
        ...new Array<number>(15).fill(0),
        n,
        ...new Array<number>(8).fill(0),
        0,
        0,
        (lifetimeSeconds >> 8) & 0xff,
        lifetimeSeconds & 0xff,
        ...text(code),
        ...text(merchant),
        ...new Array<number>(8).fill(0),
        0,
        ...new TextEncoder().encode('THB'),
    ];
}

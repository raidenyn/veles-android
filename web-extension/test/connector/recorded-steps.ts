// What the tests of the recorded device cases do and read in the same way.
import { expect } from 'vitest';

import type { ConnectorAction } from '../../src/connector';
import { eventBytes } from '../delivery/event-bytes';
import { handleOf, type Link, type RecordedRun } from './recorded-host';

/** The id of a phone of the run: 0 is the first one, 1 the second. */
export function peerOf(run: RecordedRun, phone = 0): string {
    const { fixture } = run;
    const peerId = phone === 0 ? fixture.peerId : fixture.extra[phone - 1]?.peerId;
    if (peerId === undefined) throw new Error(`no phone ${phone}`);
    return peerId;
}

/** The address that is stored for a phone. */
export async function savedHint(run: RecordedRun, phone = 0): Promise<string | undefined> {
    const peerId = peerOf(run, phone);
    const peers = await run.fixture.trust.peers();
    return peers.find((peer) => peer.installationId === peerId)?.platformHint;
}

export function row(run: RecordedRun, phone = 0) {
    const peerId = peerOf(run, phone);
    const found = run.fixture.view.last.phones.find((entry) => entry.peerId === peerId);
    if (found === undefined) throw new Error(`no row for phone ${phone}`);
    return found;
}

export const states = (run: RecordedRun): string[] => [row(run, 0).state, row(run, 1).state];

/** Does what the user did, when the recorded page posted what came of it. */
export async function act(run: RecordedRun, at: number, action: ConnectorAction): Promise<void> {
    await run.until(at);
    void run.fixture.app.handleAction(action);
}

export const connects = (run: RecordedRun): void =>
    expect(run.posts('connect')).toHaveLength(run.recorded({ type: 'connect' }));

/** One code as the phone holds it. */
export const event = (phoneId: string, n: number, value: string): number[] =>
    eventBytes({ phoneId, n, code: value, merchant: 'Shop', lifetimeSeconds: 600 });

export const code = (phoneId: string, n: number, value: string): Uint8Array =>
    Uint8Array.from(event(phoneId, n, value));

export function linkOf(run: RecordedRun, alias: string): Link {
    const link = run.links.get(handleOf(alias));
    if (link === undefined) throw new Error(`no ${alias}`);
    return link;
}

export const shownCodes = (run: RecordedRun): string[] =>
    run.fixture.view.last.codeCards.map((card) => card.code).sort();

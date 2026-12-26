import { describe, expect, it } from 'vitest';

import { LinkReleases } from '../../src/connector/link-releases';
import { SessionClock } from './session-harness';

async function settled(promise: Promise<unknown>): Promise<boolean> {
    let done = false;
    void promise.then(() => {
        done = true;
    });
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    return done;
}

function fixture() {
    const clock = new SessionClock();
    const releases = new LinkReleases({
        now: () => clock.now(),
        setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    });
    return { clock, releases };
}

describe('link releases', () => {
    it('is free 5 s after the closed link ended', async () => {
        const { clock, releases } = fixture();
        releases.update(new Set(['a']));
        const free = releases.free('a');
        clock.advance(60_000);
        expect(await settled(free)).toBe(false); // still closing
        releases.update(new Set());
        clock.advance(4_999);
        expect([await settled(free), releases.isFree('a')]).toEqual([false, false]);
        clock.advance(1);
        expect([await settled(free), releases.isFree('a')]).toEqual([true, true]);
    });

    it('holds back no other or missing address', () => {
        const { releases } = fixture();
        releases.update(new Set(['a', '']));
        expect(['b', '', undefined].map((each) => releases.isFree(each))).toEqual([
            true,
            true,
            true,
        ]);
    });

    it('starts again when a second link to the address is closed during the wait', async () => {
        const { clock, releases } = fixture();
        releases.update(new Set(['a']));
        releases.update(new Set());
        const free = releases.free('a');
        clock.advance(3_000);
        releases.update(new Set(['a']));
        releases.update(new Set());
        clock.advance(2_000);
        expect(await settled(free)).toBe(false);
        clock.advance(3_000);
        expect(await settled(free)).toBe(true);
    });
});

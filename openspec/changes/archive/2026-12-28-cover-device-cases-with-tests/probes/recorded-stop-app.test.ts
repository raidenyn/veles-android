import { expect, it } from 'vitest';
import { RecordType } from '../../src/session/wire';
import { eventBytes } from '../delivery/event-bytes';
import { RecordedRun } from './recorded-host';
const ev = (id: string, n: number, code: string) =>
    Uint8Array.from(eventBytes({ phoneId: id, n, code, merchant: 'Shop', lifetimeSeconds: 600 }));
for (const r of ['273add6/windows', '34c2a40/macos'])
    it('stop-app ' + r, async () => {
        const run = await RecordedRun.start(`otp07-follow-up/${r}/f4/stop-app`, {
            phoneAt: { 'address-3': 0 },
        });
        const { fixture } = run;
        await run.until(
            run.time({ type: 'message', connection_handle: 'connection-3' }, 1, 'in') + 60_000,
        );
        await run.links
            .get('c000000000000003')!
            .send(RecordType.PUSH_EVENT, ev(fixture.peerId, 1, '482913'));
        await run.links
            .get('c000000000000002')!
            .send(RecordType.PUSH_EVENT, ev(fixture.extra[0].peerId, 1, '771204'));
        const first = run.time({ type: 'disconnect' });
        await run.until(first);
        expect(JSON.stringify(fixture.view.last)).toMatch(/482913.*771204|771204.*482913/);
        void fixture.app.handleAction({ type: 'disconnect', connectionHandle: 'c000000000000003' });
        await run.until(run.time({ type: 'disconnect' }, 2));
        void fixture.app.handleAction({ type: 'disconnect', connectionHandle: 'c000000000000002' });
        await run.until(run.end);
        expect(run.posts('connect')).toHaveLength(run.recorded({ type: 'connect' }));
    });

import { describe, expect, it } from 'vitest';

import { OutgoingAudit, type AuditKind } from './contract-oracle';
import { MockNativePort, settledViolations, takeViolations } from './mock-port';

const SERVICE_UUID = '8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51';
const SCAN = '1111111111111111';
const DEVICE = '2222222222222222';
const CONNECTION = '3333333333333333';
const HINT = 'winrt:aabbccddeeff:0';
const RECORD = 'AQID';

type Fields = Record<string, unknown>;

const request = (type: string, id: string, fields: Fields = {}): Fields => ({
    envelope_version: 1,
    type,
    request_id: id,
    api_version: 1,
    ...fields,
});
const event = (type: string, fields: Fields = {}): Fields => ({
    envelope_version: 1,
    api_version: 1,
    type,
    ...fields,
});
const hello = (id = 'h'): Fields => ({
    envelope_version: 1,
    type: 'hello',
    request_id: id,
    api_versions: [1],
});
const readyFor = (id = 'h', fields: Fields = {}): Fields =>
    event('ready', {
        request_id: id,
        bridge_version: 'b1',
        platform: 'windows',
        capabilities: ['veles_record_v1'],
        ...fields,
    });

function ready(audit = new OutgoingAudit()): OutgoingAudit {
    audit.posted(hello());
    audit.received(readyFor());
    return audit;
}

/** A ready audit with one live scan, one device and one connection. */
function linked(): OutgoingAudit {
    const audit = ready();
    audit.issue('scan', SCAN);
    audit.issue('device', DEVICE);
    audit.issue('connection', CONNECTION);
    return audit;
}

const kinds = (audit: OutgoingAudit): AuditKind[] => audit.violations.map((each) => each.kind);

const startScan = (id: string) => request('start_scan', id, { service_uuid: SERVICE_UUID });
const stopScan = (id: string) => request('stop_scan', id, { scan_handle: SCAN });
const connectDevice = (id: string) => request('connect', id, { device_handle: DEVICE });
const disconnect = (id: string) => request('disconnect', id, { connection_handle: CONNECTION });
const send = (id: string, record = RECORD) =>
    request('send', id, { connection_handle: CONNECTION, record_base64: record });

describe('OutgoingAudit accepts the contract', () => {
    it('accepts every request with its terminal events', () => {
        const audit = ready();
        audit.posted(startScan('r1'));
        audit.received(
            event('scan_state', { request_id: 'r1', scan_handle: SCAN, status: 'started' }),
        );
        audit.received(
            event('device_found', { scan_handle: SCAN, device_handle: DEVICE, label: 'x' }),
        );
        audit.posted(connectDevice('r2'));
        audit.received(event('connected', { request_id: 'r2', connection_handle: CONNECTION }));
        audit.posted(request('connect', 'r3', { platform_hint: HINT }));
        audit.received(
            event('error', {
                request_id: 'r3',
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'x',
            }),
        );
        audit.posted(send('r4'));
        audit.received(event('sent', { request_id: 'r4', connection_handle: CONNECTION }));
        audit.posted(stopScan('r5'));
        audit.received(
            event('scan_state', { request_id: 'r5', scan_handle: SCAN, status: 'stopped' }),
        );
        audit.posted(disconnect('r6'));
        audit.received(event('disconnected', { request_id: 'r6', connection_handle: CONNECTION }));
        audit.posted(request('shutdown', 'r7'));
        audit.received(event('shutdown_complete', { request_id: 'r7' }));
        expect(audit.violations).toEqual([]);
    });

    it.each([
        'incompatible_api',
        'invalid_request',
        'unknown_handle',
        'unknown_request',
        'invalid_base64',
        'oversize_record',
        'cap_exceeded',
        'busy',
        'scan_failed',
        'connect_failed',
        'send_failed',
        'timeout',
        'internal',
    ])('frees the request id after an %s error', (code) => {
        const audit = linked();
        for (const message of [startScan('a'), stopScan('b'), connectDevice('c'), send('d')]) {
            audit.posted(message);
            audit.received(
                event('error', {
                    request_id: message.request_id,
                    code,
                    recoverability: 'fatal',
                    stage: 's',
                }),
            );
            audit.posted(message);
        }
        expect(audit.violations).toEqual([]);
    });

    it('frees a request id after its success event', () => {
        const audit = linked();
        audit.posted(send('r'));
        audit.received(event('sent', { request_id: 'r', connection_handle: CONNECTION }));
        audit.posted(send('r'));
        expect(audit.violations).toEqual([]);
    });
});

describe('OutgoingAudit reports one violation of each rule', () => {
    it.each<[string, AuditKind, (audit: OutgoingAudit) => void]>([
        ['a request before ready', 'negotiation', (a) => a.posted(startScan('r'))],
        [
            'a second hello',
            'negotiation',
            (a) => {
                a.posted(hello());
                a.posted(hello('h2'));
            },
        ],
        [
            'a post after incompatible_api',
            'negotiation',
            (a) => {
                a.posted(hello());
                a.received(
                    event('error', {
                        request_id: 'h',
                        code: 'incompatible_api',
                        recoverability: 'fatal',
                        stage: 'negotiation',
                    }),
                );
                a.posted(startScan('r'));
            },
        ],
        [
            'a post after a ready with version 2',
            'negotiation',
            (a) => {
                a.posted(hello());
                a.received(readyFor('h', { api_version: 2 }));
                a.posted(startScan('r'));
            },
        ],
        [
            'a post after a ready for another request',
            'negotiation',
            (a) => {
                a.posted(hello());
                a.received(readyFor('other'));
                a.posted(startScan('r'));
            },
        ],
    ])('%s', (_name, kind, act) => {
        const audit = new OutgoingAudit();
        act(audit);
        expect(kinds(audit)).toEqual([kind]);
    });

    it.each<[string, AuditKind, (audit: OutgoingAudit) => void]>([
        ['api_version 2', 'version', (a) => a.posted({ ...startScan('r'), api_version: 2 })],
        [
            'a missing api_version',
            'version',
            (a) => a.posted({ ...startScan('r'), api_version: undefined }),
        ],
        [
            'an outstanding request id',
            'request-id',
            (a) => {
                a.posted(startScan('r'));
                a.posted(send('r'));
            },
        ],
        [
            'stop_scan of an unknown handle',
            'handle',
            (a) => a.posted(request('stop_scan', 'r', { scan_handle: '9999999999999999' })),
        ],
        [
            'connect to an unknown device',
            'handle',
            (a) => a.posted(request('connect', 'r', { device_handle: '9999999999999999' })),
        ],
        [
            'disconnect of an unknown connection',
            'handle',
            (a) => a.posted(request('disconnect', 'r', { connection_handle: '9999999999999999' })),
        ],
        [
            'send on an unknown connection',
            'handle',
            (a) =>
                a.posted(
                    request('send', 'r', {
                        connection_handle: '9999999999999999',
                        record_base64: RECORD,
                    }),
                ),
        ],
        [
            'stop_scan of an ended scan',
            'handle',
            (a) => {
                a.received(event('scan_state', { scan_handle: SCAN, status: 'stopped' }));
                a.posted(stopScan('r'));
            },
        ],
        [
            'disconnect of an ended connection',
            'handle',
            (a) => {
                a.received(event('disconnected', { connection_handle: CONNECTION }));
                a.posted(disconnect('r'));
            },
        ],
        [
            'send on an ended connection',
            'handle',
            (a) => {
                a.received(event('disconnected', { connection_handle: CONNECTION }));
                a.posted(send('r'));
            },
        ],
        [
            'a post after shutdown',
            'end',
            (a) => {
                a.posted(request('shutdown', 's'));
                a.posted(startScan('r'));
            },
        ],
        [
            'a post after the port ended',
            'end',
            (a) => {
                a.ended();
                a.posted(startScan('r'));
            },
        ],
        ['an extra field', 'shape', (a) => a.posted({ ...startScan('r'), extra: 1 })],
        ['a missing field', 'shape', (a) => a.posted(request('start_scan', 'r'))],
        [
            'both connect targets',
            'shape',
            (a) =>
                a.posted(request('connect', 'r', { device_handle: DEVICE, platform_hint: HINT })),
        ],
        ['no connect target', 'shape', (a) => a.posted(request('connect', 'r'))],
        [
            'a long hint',
            'shape',
            (a) => a.posted(request('connect', 'r', { platform_hint: 'x'.repeat(257) })),
        ],
        ['non-canonical base64', 'shape', (a) => a.posted(send('r', 'AQI'))],
        [
            'an oversize record',
            'shape',
            (a) => a.posted(send('r', Buffer.alloc(5121).toString('base64'))),
        ],
    ])('%s', (_name, kind, act) => {
        const audit = linked();
        act(audit);
        expect(kinds(audit)).toEqual([kind]);
    });

    it('ignores malformed events', () => {
        const audit = linked();
        audit.received({ type: 'unknown' });
        audit.received({
            ...event('disconnected', { connection_handle: CONNECTION }),
            api_version: 2,
        });
        audit.received(event('disconnected', { connection_handle: 'nope' }));
        audit.posted(send('r'));
        expect(audit.violations).toEqual([]);
    });

    it('keeps the values of a message out of the violations', () => {
        const audit = ready();
        audit.posted(request('connect', 'r', { device_handle: DEVICE, platform_hint: HINT }));
        audit.posted(send('r2'));
        const text = JSON.stringify(audit.violations);
        for (const secret of [DEVICE, CONNECTION, HINT, RECORD]) expect(text).not.toContain(secret);
    });
});

describe('MockNativePort audit', () => {
    it('reports a violation once, and not again', () => {
        const port = new MockNativePort();
        port.postMessage(startScan('r'));
        expect(takeViolations().map((each) => each.kind)).toEqual(['negotiation']);
        expect(takeViolations()).toEqual([]);
    });

    it('feeds events and the end to the audit before the listeners run', async () => {
        const port = new MockNativePort();
        port.postMessage(hello());
        const posted: AuditKind[] = [];
        port.onMessage.addListener(() => port.postMessage(startScan('r')));
        port.onDisconnect.addListener(() => {
            port.postMessage(startScan('r2'));
            posted.push(...takeViolations().map((each) => each.kind));
        });
        await port.emit(readyFor());
        expect(takeViolations()).toEqual([]);
        await port.disconnect();
        expect(posted).toEqual(['end']);
    });

    it('waits for posts that are still on their way, and names the test of the port', async () => {
        const port = new MockNativePort();
        port.onMessage.addListener(() => {
            void Promise.resolve()
                .then(() => Promise.resolve())
                .then(() => port.postMessage(startScan('r')));
        });
        void port.emit(readyFor());

        const violations = await settledViolations();

        expect(violations).toEqual([
            expect.objectContaining({
                kind: 'negotiation',
                test: expect.stringContaining('waits for posts that are still on their way'),
            }),
        ]);
    });

    it('audits nothing for an exempt port', () => {
        const port = new MockNativePort({ unaudited: 'posts no envelopes' });
        port.postMessage('anything');
        expect(takeViolations()).toEqual([]);
    });
});

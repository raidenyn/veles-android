import { describe, expect, it } from 'vitest';

import { searchDevices } from '../../src/connector/search-devices';
import type { ConnectorSnapshot } from '../../src/connector/state';

type Device = ConnectorSnapshot['devices'][number];
type Connection = ConnectorSnapshot['connections'][number];

const device = (handle: string, scanHandle: string, generation: number, hint?: string): Device => ({
    handle,
    label: `label ${handle}`,
    ...(hint === undefined ? {} : { platformHint: hint }),
    scanHandle,
    generation,
    advertisementBytes: 0,
});

const link = (
    handle: string,
    status: Connection['status'],
    extra: { deviceHandle?: string; platformHint?: string },
): Connection => ({
    handle,
    status,
    generation: 1,
    queuedOperations: 0,
    queuedBytes: 0,
    sendInFlight: false,
    ...extra,
});

function snapshot(devices: Device[], connections: Connection[] = []): ConnectorSnapshot {
    return { scans: [], devices, connections, diagnostics: [] } as unknown as ConnectorSnapshot;
}

const handles = (found: readonly { handle: string }[]) => found.map((each) => each.handle);

describe('search devices', () => {
    it('leaves out devices of another scan', () => {
        const found = searchDevices(
            snapshot([device('d1', 'old', 1), device('d2', 'new', 2)]),
            'new',
            new Set(),
        );
        expect(handles(found)).toEqual(['d2']);
    });

    it('leaves out a device whose handle a linked connection uses', () => {
        const found = searchDevices(
            snapshot(
                [device('d1', 's', 1), device('d2', 's', 2)],
                [link('c1', 'connected', { deviceHandle: 'd1' })],
            ),
            's',
            new Set(['c1']),
        );
        expect(handles(found)).toEqual(['d2']);
    });

    it('leaves out a device whose address a linked connection has', () => {
        const found = searchDevices(
            snapshot(
                [device('d1', 's', 1, 'a'), device('d2', 's', 2, 'b')],
                [link('c1', 'connected', { platformHint: 'a' })],
            ),
            's',
            new Set(['c1']),
        );
        expect(handles(found)).toEqual(['d2']);
    });

    it.each(['connected', 'disconnecting'] as const)(
        'keeps the device of a connection that is not linked, in status %s',
        (status) => {
            const found = searchDevices(
                snapshot([device('d1', 's', 1, 'a')], [link('c1', status, { deviceHandle: 'd1' })]),
                's',
                new Set(),
            );
            expect(handles(found)).toEqual(['d1']);
        },
    );

    it('keeps two devices without an address although a linked connection has none either', () => {
        const found = searchDevices(
            snapshot([device('d1', 's', 1), device('d2', 's', 2)], [link('c1', 'connected', {})]),
            's',
            new Set(['c1']),
        );
        expect(handles(found)).toEqual(['d2', 'd1']);
    });

    it('lists the newest first and drops the fields that only the host needs', () => {
        const found = searchDevices(
            snapshot([device('d1', 's', 1, 'a'), device('d3', 's', 3), device('d2', 's', 2)]),
            's',
            new Set(),
        );
        expect(found).toEqual([
            { handle: 'd3', label: 'label d3' },
            { handle: 'd2', label: 'label d2' },
            { handle: 'd1', label: 'label d1', platformHint: 'a' },
        ]);
    });

    it('has no device without a scan', () => {
        expect(searchDevices(snapshot([device('d1', 's', 1)]), null, new Set())).toEqual([]);
    });
});

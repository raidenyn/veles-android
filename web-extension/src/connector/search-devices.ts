// Which devices the list of a search shows (design D3): those of its own scan, each once.

import type { ConnectorSnapshot } from './state';

export interface SearchDevice {
    handle: string;
    label: string;
    platformHint?: string;
}

type Device = ConnectorSnapshot['devices'][number];
type Connection = ConnectorSnapshot['connections'][number];

/** A phone's link uses the device by its handle or by its address. */
export function usedBy(device: Device, links: readonly Connection[]): boolean {
    return links.some(
        (link) =>
            link.deviceHandle === device.handle ||
            (device.platformHint !== undefined && link.platformHint === device.platformHint),
    );
}

/** `linked`: the handles of the connections that belong to a phone. */
export function searchDevices(
    snapshot: ConnectorSnapshot,
    listScan: string | null,
    linked: ReadonlySet<string>,
): SearchDevice[] {
    const links = snapshot.connections.filter((connection) => linked.has(connection.handle));
    return snapshot.devices
        .filter((device) => device.scanHandle === listScan && !usedBy(device, links))
        .sort((a, b) => b.generation - a.generation)
        .map(({ handle, label, platformHint }) => ({
            handle,
            label,
            ...(platformHint === undefined ? {} : { platformHint }),
        }));
}

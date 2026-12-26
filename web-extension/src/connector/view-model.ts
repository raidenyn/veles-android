// Pure presentation model for the connector page.
//
// The UI never interprets raw host events or trust records directly. This
// module turns a controller snapshot plus a small amount of UI lifecycle state
// into bounded, already-labelled rows and explicit guidance. No dynamic string
// here is HTML: the DOM renderer always assigns it with `textContent`.

import type { AutomaticCopyResult, AutomaticCopyState } from './automatic-copy';
import type { LiveEvent } from '../delivery/history';
import { copyPanel, type CopyPanel } from './copy-panel';
import { codeCards, formatAmount, fullName, type CodeCard } from './code-cards';
import { errorMessage, guidanceFor, phoneFailureText, type System } from './page-text';
import type { PairingView } from './pairing-flow';
import {
    phoneNames,
    phoneRows,
    type PhoneName,
    type PhoneFacts,
    type PhoneRow,
    type SearchTarget,
} from './phones';
import {
    type FoundDevice,
    resetPanel,
    searchPanel,
    noticeText,
    type ResetPanel,
    type SearchPanel,
} from './panels';
import type { TrustStatus } from './revocation';
import type { TrialState } from './search-trials';
import { searchDevices } from './search-devices';
import type { PullState } from '../delivery/pull';
import type { ConnectorFailure } from './errors';
import type { WireEvent } from './protocol';
import type { ConnectionStatus, ConnectorSnapshot } from './state';

export type FailureLike = ConnectorFailure | Extract<WireEvent, { type: 'error' }>;

export type ConnectorPhase =
    | 'starting'
    | 'connecting_host'
    | 'ready'
    | 'failed'
    | 'disconnected'
    | 'shut_down';

export interface ReadySummary {
    apiVersion: number;
    bridgeVersion: string;
    platform: 'windows' | 'macos';
    capabilities: readonly string[];
}

export interface ReconnectView {
    attempts: number;
    maxAttempts: number;
    scheduled: boolean;
    inFlight: boolean;
    suppressed: boolean;
    /** The cycle used its last attempt. */
    exhausted: boolean;
}

export interface ViewModelContext {
    phase?: ConnectorPhase;
    ready?: ReadySummary | null;
    failure?: FailureLike | null;
    reconnect?: ReconnectView | null;
    macPermissionDenied?: boolean;
    shuttingDown?: boolean;
    /** The open full sessions, by connection handle. */
    pullSessions?: ReadonlyMap<string, PullSessionView>;
    codes?: readonly LiveEvent[];
    /** False until the stored codes were read. */
    codesLoaded?: boolean;
    copy?: CopyState;
    automaticCopy?: { state: AutomaticCopyState; result: AutomaticCopyResult | null };
    notice?: Notice | null;
    trustStatus?: TrustStatus;
    phones?: readonly PhoneFacts[];
    searchTarget?: SearchTarget | null;
    /** The scan whose devices the search list shows, also after it stopped. */
    listScan?: string | null;
    /** What the page itself does with the devices of a search. */
    trials?: ReadonlyMap<string, TrialState>;
    searchByUser?: boolean;
    /** A failure that a user action caused; `chosen` when its device was chosen in a search. */
    userFailure?: UserFailure | null;
    pairing?: PairingView;
    /** The browser's system; the bridge's own platform wins when it is known. */
    system?: System;
}

/** The outcome of the last copy, on its card. */
export type CopyState = { key: string; result: 'copied' | 'failed' } | null;

export type Notice =
    | { kind: 'code_expired' }
    | { kind: 'removal_unconfirmed'; label: string }
    | { kind: 'reset_failed' }
    | { kind: 'setting_not_saved'; on: boolean };

export interface UserFailure {
    peerId: string;
    failure: FailureLike;
    chosen: boolean;
}

export interface PullSessionView {
    /** What the last pull of this session did; undefined before one and after a failed send. */
    pull?: PullState;
    removalPending: boolean;
}

export type GuidanceKind =
    | 'missing_host'
    | 'incompatible_api'
    | 'macos_permission'
    | 'port_closed'
    | 'timeout'
    | 'ambiguous_send'
    | 'bluetooth'
    | 'busy'
    | 'retryable'
    | 'fatal';

export interface Guidance {
    kind: GuidanceKind;
    title: string;
    message: string;
    actionLabel: string | null;
    canRetry: boolean;
    bleControlsEnabled: boolean;
    /** True when there is deliberately no control that re-sends a record. */
    noAutomaticReplay: boolean;
    /** The page offers the download of the Native Bridge. */
    installLink: boolean;
}

export interface ControlState {
    enabled: boolean;
    visible: boolean;
    label: string;
}

export interface ConnectorControls {
    ble: boolean;
    search: ControlState;
    stopScan: ControlState;
    reconnect: ControlState;
    shutdown: ControlState;
}

export interface DeviceRow {
    handle: string;
    label: string;
    platformHint?: string;
    hintLabel: string | null;
    canConnect: boolean;
}

export interface ConnectionRow {
    handle: string;
    label: string;
    status: ConnectionStatus;
    platformHint?: string;
    hintLabel: string | null;
    queuedOperations: number;
    queuedBytes: number;
    canDisconnect: boolean;
    pullText: string | null;
    canRefresh: boolean;
}

export interface DiagnosticRow {
    at: number;
    text: string;
}

export interface ConnectorHostView {
    state: 'starting' | 'connecting' | 'ready' | 'failed' | 'closed';
    platform?: 'windows' | 'macos';
    bridgeVersion?: string;
    apiVersion?: number;
    capabilities: readonly string[];
}

export interface ConnectorErrorView {
    message: string;
    code: string;
    stage: string;
    recoverable: boolean;
}

export interface ConnectorViewModel {
    phase: ConnectorPhase;
    statusText: string;
    hostStatusText: string;
    scanStatusText: string;
    reconnectStatusText: string | null;
    host: ConnectorHostView;
    guidance: Guidance | null;
    error: ConnectorErrorView | null;
    controls: ConnectorControls;
    devices: DeviceRow[];
    connections: ConnectionRow[];
    diagnostics: DiagnosticRow[];
    pairing: PairingView;
    /** The scan that Stop search ends; null while none runs. */
    scanHandle: string | null;
    codeCards: CodeCard[];
    codesLoaded: boolean;
    automaticCopy: CopyPanel;
    /** The title of the tab: a failed automatic copy shows also while another tab is in front. */
    title: string;
    phones: PhoneRow[];
    search: SearchPanel;
    reset: ResetPanel | null;
    notice: string | null;
}

const UI_DIAGNOSTICS_MAX = 50;

export { formatAmount, guidanceFor };

function scanHandle(snapshot: ConnectorSnapshot): string | null {
    const scan = snapshot.scans.find(
        (each) => each.status === 'started' || each.status === 'stopping',
    );
    return scan?.handle ?? null;
}

function pairingView(context: ViewModelContext): PairingView {
    return context.pairing ?? { step: 'closed' };
}
const HINT_DISPLAY_MAX = 80;

function hintLabel(hint: string | undefined): string | null {
    if (hint === undefined || hint.length === 0) return null;
    const display = hint.length > HINT_DISPLAY_MAX ? `${hint.slice(0, HINT_DISPLAY_MAX)}…` : hint;
    return `Unverified hint: ${display}`;
}

function pullText(pull: PullState | undefined): string | null {
    switch (pull?.kind) {
        case undefined:
            return null;
        case 'pulling':
            return 'Requesting recent codes…';
        case 'received':
            return `Received ${pull.count} recent code${pull.count === 1 ? '' : 's'}.`;
        case 'empty':
            return 'No recent codes on this phone.';
        case 'pushed':
            return 'Received a new code.';
        case 'blocked':
            return pull.policy === 0
                ? 'The phone does not share codes while locked. Unlock it, then refresh.'
                : 'The phone does not share codes while its display is off. Turn it on, then refresh.';
    }
}

function canRefresh(status: ConnectionStatus, session: PullSessionView | undefined): boolean {
    if (session === undefined || status !== 'connected') return false;
    return session.pull?.kind !== 'pulling' && !session.removalPending;
}

function formatDiagnostic(at: number, direction: string, type: string, extra: string): string {
    const stamp = Number.isFinite(at) ? new Date(at).toISOString().slice(11, 19) : '--:--:--';
    return extra.length > 0
        ? `${stamp} ${direction} ${type} ${extra}`
        : `${stamp} ${direction} ${type}`;
}

function diagnosticText(entry: ConnectorSnapshot['diagnostics'][number]): string {
    const parts: string[] = [];
    if (entry.code !== undefined) parts.push(`code=${entry.code}`);
    if (entry.stage !== undefined) parts.push(`stage=${entry.stage}`);
    if (entry.scan_handle !== undefined) parts.push(`scan=${entry.scan_handle}`);
    if (entry.device_handle !== undefined) parts.push(`device=${entry.device_handle}`);
    if (entry.connection_handle !== undefined) parts.push(`connection=${entry.connection_handle}`);
    if (entry.bytes !== undefined) parts.push(`bytes=${entry.bytes}`);
    return formatDiagnostic(entry.at, entry.direction, entry.type, parts.join(' '));
}

function derivePhase(context: ViewModelContext, ready: ReadySummary | null): ConnectorPhase {
    if (context.phase !== undefined) return context.phase;
    if (context.shuttingDown === true) return 'shut_down';
    if (ready !== null) return 'ready';
    return context.failure === null || context.failure === undefined ? 'starting' : 'failed';
}

function hostText(
    phase: ConnectorPhase,
    ready: ReadySummary | null,
    failure: FailureLike | null,
): string {
    if (ready !== null) {
        return `Bridge ${ready.bridgeVersion} · ${ready.platform === 'macos' ? 'macOS' : 'Windows'} · API ${ready.apiVersion}`;
    }
    if (failure?.code === 'missing_host') return 'Native bridge not installed';
    if (failure?.code === 'incompatible_api') return 'Native bridge incompatible';
    if (phase === 'connecting_host') return 'Connecting to the local bridge…';
    if (phase === 'shut_down') return 'Bridge shut down';
    if (phase === 'disconnected' || (failure !== null && failure !== undefined)) {
        return 'Bridge disconnected';
    }
    return 'Starting connector…';
}

/** The page's own failure first, else what the last action of the user ran into. */
function errorView(
    failure: FailureLike | null,
    context: ViewModelContext,
): ConnectorErrorView | null {
    const shown = failure ?? context.userFailure?.failure ?? null;
    if (shown === null) return null;
    return {
        message: failure === null ? userMessage(context) : errorMessage(shown),
        code: shown.code,
        stage: shown.stage,
        recoverable: shown.recoverability === 'retryable',
    };
}

function userMessage(context: ViewModelContext): string {
    const user = context.userFailure as UserFailure;
    const phone = context.phones?.find((each) => each.peerId === user.peerId);
    const names = phoneNames(context.phones ?? []);
    const own = names.get(user.peerId);
    if (phone === undefined || own === undefined) return errorMessage(user.failure);
    return phoneFailureText(fullName(own), user.failure, {
        scope: phone.failure?.scope ?? 'phone',
        chosen: user.chosen,
        unfinished: phone.record !== 'active',
    });
}

function rows(
    context: ViewModelContext,
    ble: boolean,
    windows: boolean,
    connections: readonly ConnectionRow[],
): PhoneRow[] {
    const row = (handle: string): ConnectionRow | undefined =>
        connections.find((each) => each.handle === handle);
    const chosen = context.userFailure;
    return phoneRows(context.phones ?? [], {
        ble,
        windows,
        pairing: ['choose', 'code', 'running'].includes(pairingView(context).step),
        canDisconnect: (handle) => row(handle)?.canDisconnect === true,
        canRefresh: (handle) => row(handle)?.canRefresh === true,
        pullText: (session) => pullText(session?.pull),
        sessions: context.pullSessions ?? new Map(),
        chosenFailure: chosen?.chosen === true ? chosen.peerId : null,
    });
}

function automaticCopyParts(
    context: ViewModelContext,
    names: ReadonlyMap<string, PhoneName>,
): Pick<ConnectorViewModel, 'automaticCopy' | 'title'> {
    const { state, result } = context.automaticCopy ?? { state: 'off', result: null };
    const automaticCopy = copyPanel(state, result, names);
    const title = 'Veles OTP Connector';
    return { automaticCopy, title: automaticCopy.failed ? `Not copied – ${title}` : title };
}

/** The parts of the page that are about phones and their codes. */
function pageParts(
    context: ViewModelContext,
    snapshot: ConnectorSnapshot,
    connections: readonly ConnectionRow[],
    ble: boolean,
): Pick<
    ConnectorViewModel,
    | 'codeCards'
    | 'codesLoaded'
    | 'automaticCopy'
    | 'title'
    | 'phones'
    | 'search'
    | 'reset'
    | 'notice'
    | 'pairing'
> {
    const platform = context.ready?.platform ?? context.system;
    const names = phoneNames(context.phones ?? []);
    return {
        codeCards: codeCards(context.codes ?? [], names, context.copy ?? null),
        codesLoaded: context.codesLoaded ?? true,
        ...automaticCopyParts(context, names),
        phones: rows(context, ble, platform === 'windows', connections),
        search: searchPanel(context.searchTarget ?? null, context.searchByUser === true, {
            pairing: pairingView(context),
            devices: listedDevices(context, snapshot, ble),
            names,
        }),
        reset: resetPanel(context.trustStatus),
        notice: noticeText(context.notice ?? null),
        pairing: pairingView(context),
    };
}

/** A device that a phone's link uses is not offered again. */
function listedDevices(
    context: ViewModelContext,
    snapshot: ConnectorSnapshot,
    ble: boolean,
): FoundDevice[] {
    const linked = new Set(
        (context.phones ?? []).flatMap((phone) =>
            phone.connectionHandle === null ? [] : [phone.connectionHandle],
        ),
    );
    // The list of a pairing shows no tries.
    const trials = context.searchTarget?.kind === 'phone' ? context.trials : undefined;
    return searchDevices(snapshot, context.listScan ?? null, linked).map(({ handle, label }) => ({
        handle,
        label,
        canConnect: ble,
        trial: trials?.get(handle) ?? null,
    }));
}

type Scan = ConnectorSnapshot['scans'][number];

function mayUseBle(
    phase: ConnectorPhase,
    guidance: Guidance | null,
    context: ViewModelContext,
): boolean {
    return (
        (phase === 'ready' || (phase === 'failed' && guidance?.bleControlsEnabled === true)) &&
        guidance?.bleControlsEnabled !== false &&
        context.shuttingDown !== true
    );
}

function deviceRows(snapshot: ConnectorSnapshot, ble: boolean): DeviceRow[] {
    const connectedDevices = new Set(
        snapshot.connections
            .map((connection) => connection.deviceHandle)
            .filter((handle): handle is string => handle !== undefined),
    );
    return snapshot.devices.map((device) => ({
        handle: device.handle,
        label: device.label,
        ...(device.platformHint === undefined ? {} : { platformHint: device.platformHint }),
        hintLabel: hintLabel(device.platformHint),
        canConnect: ble && !connectedDevices.has(device.handle),
    }));
}

function connectionRows(
    snapshot: ConnectorSnapshot,
    context: ViewModelContext,
    ble: boolean,
): ConnectionRow[] {
    const devicesByHandle = new Map(snapshot.devices.map((device) => [device.handle, device]));
    return snapshot.connections.map((connection) => {
        const device =
            connection.deviceHandle === undefined
                ? undefined
                : devicesByHandle.get(connection.deviceHandle);
        const session = context.pullSessions?.get(connection.handle);
        return {
            handle: connection.handle,
            label: device?.label ?? 'Paired phone',
            status: connection.status,
            ...(connection.platformHint === undefined
                ? {}
                : { platformHint: connection.platformHint }),
            hintLabel: hintLabel(connection.platformHint),
            queuedOperations: connection.queuedOperations,
            queuedBytes: connection.queuedBytes,
            canDisconnect: ble && connection.status !== 'disconnecting',
            pullText: pullText(session?.pull),
            canRefresh: canRefresh(connection.status, session),
        };
    });
}

function scanText(snapshot: ConnectorSnapshot, activeScan: Scan | undefined): string {
    if (activeScan !== undefined) {
        const label = activeScan.status === 'stopping' ? 'Stopping search' : 'Searching';
        return `${label} · ${activeScan.deviceCount} phone${activeScan.deviceCount === 1 ? '' : 's'} found.`;
    }
    if (snapshot.scans.some((scan) => scan.status === 'starting')) return 'Starting search…';
    return 'Not searching.';
}

function reconnectText(reconnect: ReconnectView | null): string | null {
    if (reconnect === null) return null;
    const { attempts, maxAttempts } = reconnect;
    if (reconnect.inFlight) {
        return `Reconnect attempt ${Math.min(attempts, maxAttempts)} of ${maxAttempts} in progress.`;
    }
    if (reconnect.scheduled) {
        return `Reconnect attempt ${Math.min(attempts + 1, maxAttempts)} of ${maxAttempts} pending.`;
    }
    return reconnect.exhausted
        ? `Reconnect stopped after ${attempts} of ${maxAttempts} attempts.`
        : null;
}

function phaseText(phase: ConnectorPhase): string {
    switch (phase) {
        case 'ready':
            return 'Connector ready.';
        case 'connecting_host':
            return 'Connecting to the Veles Native Bridge…';
        case 'shut_down':
            return 'Native bridge shut down.';
        default:
            return 'Starting connector…';
    }
}

function hostState(phase: ConnectorPhase): ConnectorHostView['state'] {
    switch (phase) {
        case 'connecting_host':
            return 'connecting';
        case 'ready':
        case 'starting':
        case 'failed':
            return phase;
        default:
            return 'closed';
    }
}

function hostView(phase: ConnectorPhase, ready: ReadySummary | null): ConnectorHostView {
    return {
        state: hostState(phase),
        ...(ready === null
            ? {}
            : {
                  platform: ready.platform,
                  bridgeVersion: ready.bridgeVersion,
                  apiVersion: ready.apiVersion,
              }),
        capabilities: ready?.capabilities ?? [],
    };
}

function reconnectLabel(guidance: Guidance | null): string {
    switch (guidance?.kind) {
        case 'missing_host':
        case 'incompatible_api':
        case 'macos_permission':
            return 'Retry';
        default:
            return 'Reconnect';
    }
}

function controls(
    snapshot: ConnectorSnapshot,
    activeScan: Scan | undefined,
    ble: boolean,
    page: { phase: ConnectorPhase; guidance: Guidance | null; shuttingDown: boolean },
): ConnectorControls {
    const hasRunningScan = snapshot.scans.some(
        (scan) => scan.status === 'starting' || scan.status === 'started',
    );
    return {
        ble,
        search: {
            enabled: ble && !hasRunningScan,
            visible: true,
            label: hasRunningScan ? 'Search running' : 'Search for phones',
        },
        stopScan: {
            enabled: ble && activeScan?.status === 'started' && !activeScan.locallyExpired,
            visible: activeScan !== undefined,
            label: 'Stop search',
        },
        reconnect: {
            enabled: !page.shuttingDown,
            visible: true,
            label: reconnectLabel(page.guidance),
        },
        shutdown: {
            enabled: !page.shuttingDown && page.phase !== 'shut_down',
            visible: true,
            label: 'Shut down',
        },
    };
}

export function buildViewModel(
    snapshot: ConnectorSnapshot,
    context: ViewModelContext = {},
): ConnectorViewModel {
    const ready = context.ready ?? null;
    const failure = context.failure ?? null;
    const phase = derivePhase(context, ready);
    const guidance = guidanceFor(failure, {
        platform: ready?.platform ?? null,
        system: context.system ?? 'other',
        macPermissionDenied: context.macPermissionDenied === true,
    });
    const ble = mayUseBle(phase, guidance, context);
    const activeScan = snapshot.scans.find(
        (scan) => scan.status === 'started' || scan.status === 'stopping',
    );
    const devices = deviceRows(snapshot, ble);
    const connections = connectionRows(snapshot, context, ble);

    return {
        phase,
        statusText: guidance?.title ?? phaseText(phase),
        hostStatusText: hostText(phase, ready, failure),
        scanStatusText: scanText(snapshot, activeScan),
        reconnectStatusText: reconnectText(context.reconnect ?? null),
        host: hostView(phase, ready),
        guidance,
        error: errorView(failure, context),
        controls: controls(snapshot, activeScan, ble, {
            phase,
            guidance,
            shuttingDown: context.shuttingDown === true,
        }),
        devices,
        connections,
        ...pageParts(context, snapshot, connections, ble),
        scanHandle: scanHandle(snapshot),
        diagnostics: snapshot.diagnostics
            .slice(-UI_DIAGNOSTICS_MAX)
            .map((entry) => ({ at: entry.at, text: diagnosticText(entry) })),
    };
}

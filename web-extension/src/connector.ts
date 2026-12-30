// MV3 connector page bootstrap and UI orchestration.
//
// The connector document owns exactly one Native Messaging port (through the
// controller) and presents startup, search, connection, error and shutdown
// state. It answers the launcher ping without opening a port on ping, then
// opens the host and negotiates `hello` on startup.
//
// A transport connect is not success. Every connection the connector opens is
// handed to the session manager with one intended trust-record id and only
// counts (and only marks the UI ready) after the §11.3 authentication gate has
// opened. Trust reads never establish identity; only the session manager's
// stage-bound verifier can write successful-authentication metadata.

import { AutomaticCopy, type AutomaticCopyPorts } from './connector/automatic-copy';
import { BluetoothWatch } from './connector/bluetooth-watch';
import { readAutomaticCopy, writeAutomaticCopy } from './delivery/copy-setting';
import { ConnectorController } from './connector/controller';
import { searchDevices, usedBy } from './connector/search-devices';
import { SearchTrials } from './connector/search-trials';
import { gateNativePort } from './connector/lifecycle';
import { BootstrapLifecycle, activateGeneration } from './connector/bootstrap-lifecycle';
import {
    synthesizeAuthenticationFailed,
    synthesizeMissingHost,
    synthesizePortClosed,
    synthesizeProtocolViolation,
    synthesizePullFailed,
    type ConnectorFailure,
} from './connector/errors';
import {
    connectFailureScope,
    isBluetoothFailure,
    isRadioFailure,
    linkFailure,
} from './connector/failure-scope';
import {
    createChromeTrustHintSource,
    type PeerHint,
    type ReconnectTarget,
    type TrustHintSource,
} from './connector/hints';
import {
    ConnectorOwnership,
    type ConnectorOwnershipApi,
    type OwnershipClaimOutcome,
} from './connector/ownership';
import {
    PhoneConnects,
    type ConnectAttempt,
    type ConnectOutcome,
} from './connector/phone-connects';
import { LinkReleases } from './connector/link-releases';
import { isActiveFamily, PhoneDirectory, shortFingerprint } from './connector/phone-directory';
import { PhoneStates, type PhoneFacts, type SearchTarget } from './connector/phones';
import { browserSystem, type System } from './connector/page-text';
import { DocumentConnectorView } from './connector/page-view';
import { PairingFlow, type PairingView } from './connector/pairing-flow';
import type { ConnectorClose, ConnectorResult, NativePortLike } from './connector/port';
import type { WireEvent } from './connector/protocol';
import {
    RECONNECT_MAX_ATTEMPTS,
    RELEASE_DELAY_MS,
    ReconnectPolicy,
    type ReconnectAttempt,
    type ReconnectOutcome,
} from './connector/reconnect';
import {
    createRevocationCoordinator,
    type PeerSummary,
    type RevocationCoordinator,
    type TrustStatus,
} from './connector/revocation';
import {
    SessionManager,
    type RemovalResult,
    type SessionController,
    type SessionOpenResult,
} from './connector/sessions';
import type { ConnectorSnapshot, ConnectTarget } from './connector/state';
import {
    buildViewModel,
    type ConnectorPhase,
    type ConnectorViewModel,
    type CopyState,
    type Notice,
    type FailureLike,
    type PullSessionView,
    type ReadySummary,
    type UserFailure,
} from './connector/view-model';
import { eventKey, OtpHistory } from './delivery/history';
import { HistoryMirror, type HistoryPorts } from './delivery/history-mirror';
import { HISTORY_KEY } from './delivery/history-store';
import { PullClient, type PullOutcome } from './delivery/pull';
import type { ClientEngineDeps } from './session/engine';
import type { DevelopmentProbe } from './debug/probe';
import { ActivationEngine, composeHandlers } from './pairing/activation';
import { initPairingCore } from './pairing/core';
import { PairingLink } from './pairing/link';
import { ProofRegistry } from './pairing/proofs';
import { createRemovalHandler, type RemovalOperations } from './session/removal';
import { SessionClass } from './session/wire';
import { bytes } from './trust/model';
import { normalizeLowS } from './session/ecdsa';
import { IndexedDbIdentityStore } from './trust/identity';
import { ChromeLocalStore, trustLock } from './trust/storage';
import { ChromeTrustRepository, type AuthenticationVerifier } from './trust/repository';

export const CONNECTOR_PING_TYPE = 'veles.connector.ping';
export const CONNECTOR_PONG_TYPE = 'veles.connector.pong';

export interface ConnectorPong {
    type: typeof CONNECTOR_PONG_TYPE;
    tabId: number;
    windowId: number;
}

export interface ConnectorPingSender {
    id?: string;
}

export interface ConnectorCurrentTab {
    id?: number;
    windowId?: number;
}

export type ConnectorPingResponder = (
    message: unknown,
    sender: ConnectorPingSender,
    sendResponse: (response?: unknown) => void,
) => boolean;

export interface ConnectorPingApi {
    runtime: {
        id?: string;
        onMessage: {
            addListener(listener: ConnectorPingResponder): void;
        };
    };
    tabs: {
        getCurrent(): Promise<ConnectorCurrentTab | undefined>;
    };
}

function isConnectorPing(message: unknown): boolean {
    return (
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === CONNECTOR_PING_TYPE
    );
}

function isLocatableTab(tab: ConnectorCurrentTab | undefined): tab is {
    id: number;
    windowId: number;
} {
    return (
        tab !== undefined &&
        typeof tab.id === 'number' &&
        Number.isInteger(tab.id) &&
        tab.id >= 0 &&
        typeof tab.windowId === 'number' &&
        Number.isInteger(tab.windowId) &&
        tab.windowId >= 0
    );
}

// Only the extension itself may drive the bootstrap responder. Chrome supplies
// sender.id for extension pages; a missing or foreign id is ignored.
function isExtensionSender(sender: ConnectorPingSender, runtimeId: string | undefined): boolean {
    return (
        typeof runtimeId === 'string' &&
        runtimeId.length > 0 &&
        typeof sender.id === 'string' &&
        sender.id === runtimeId
    );
}

export function makeConnectorPingListener(api: ConnectorPingApi): ConnectorPingResponder {
    return (message, sender, sendResponse) => {
        if (!isConnectorPing(message)) return false;
        if (!isExtensionSender(sender, api.runtime.id)) return false;

        void api.tabs.getCurrent().then(
            (tab) => {
                if (!isLocatableTab(tab)) {
                    sendResponse(undefined);
                    return;
                }
                sendResponse({
                    type: CONNECTOR_PONG_TYPE,
                    tabId: tab.id,
                    windowId: tab.windowId,
                });
            },
            () => sendResponse(undefined),
        );
        return true;
    };
}

export function registerConnectorPing(api: ConnectorPingApi): void {
    api.runtime.onMessage.addListener(makeConnectorPingListener(api));
}

// ---------------------------------------------------------------------------
// UI actions and view contract
// ---------------------------------------------------------------------------

export type ConnectorAction =
    | { type: 'search' }
    | { type: 'stop_scan'; handle: string }
    | { type: 'connect'; deviceHandle: string; peerId?: string }
    | { type: 'connect_phone'; peerId: string }
    | { type: 'close_search' }
    | { type: 'open_pairing' }
    | { type: 'close_pairing' }
    | { type: 'remove_phone'; peerId: string }
    | { type: 'reset_pairing' }
    | { type: 'copy_code'; key: string }
    | { type: 'set_automatic_copy'; on: boolean }
    | { type: 'disconnect'; connectionHandle: string }
    | { type: 'refresh_codes'; connectionHandle: string }
    | { type: 'retry' }
    | { type: 'shutdown' };

export interface ConnectorView {
    render(viewModel: ConnectorViewModel): void;
    onAction(listener: (action: ConnectorAction) => void): () => void;
    onPairingCode?(listener: (code: string) => void): () => void;
    dispose?(): void;
}

type ReadyEvent = Extract<WireEvent, { type: 'ready' }>;
type ScanStateEvent = Extract<WireEvent, { type: 'scan_state' }>;
type ConnectedEvent = Extract<WireEvent, { type: 'connected' }>;
type ShutdownCompleteEvent = Extract<WireEvent, { type: 'shutdown_complete' }>;

export interface ConnectorControllerLike extends SessionController {
    open(): void;
    hello(): Promise<ConnectorResult<ReadyEvent>>;
    startScan(): Promise<ConnectorResult<ScanStateEvent>>;
    stopScan(scanHandle: string): Promise<ConnectorResult<ScanStateEvent>>;
    connect(
        target: { deviceHandle: string } | { platformHint: string },
    ): Promise<ConnectorResult<ConnectedEvent>>;
    shutdown(): Promise<ConnectorResult<ShutdownCompleteEvent>>;
    close(intent?: 'user' | 'shutdown' | 'protocol'): Promise<void>;
    onFailure(listener: (failure: ConnectorFailure) => void): () => void;
    onWireError(listener: (event: Extract<WireEvent, { type: 'error' }>) => void): () => void;
}

/**
 * The session wiring the connector needs. The repository is created here so its
 * verifier can delegate to the manager's stage-bound verifier.
 */
export interface ConnectorSessionOptions {
    createRepository(
        verifier: AuthenticationVerifier,
        proofs: ProofRegistry,
        /** The store-failure sink; the composition root routes it to fail-closed (design D6). */
        onStoreFailure?: () => void,
    ): ChromeTrustRepository;
    createEngineDeps(
        handle: string,
        peerId: string,
        localInstallationId: Uint8Array,
        repository: ChromeTrustRepository,
        proofs: ProofRegistry,
    ): ClientEngineDeps;
}

export interface ConnectorAppDeps {
    controller: ConnectorControllerLike;
    view: ConnectorView;
    trustSource?: TrustHintSource;
    session?: ConnectorSessionOptions;
    /** The stored history; without it the codes live only as long as the page. */
    codes?: HistoryPorts;
    copyText?: (text: string) => Promise<void>;
    /** The setting and the helper of automatic copy; without them the setting loads as off. */
    automaticCopy?: AutomaticCopyPorts;
    /** The browser's system, for the words about the Native Bridge. */
    system?: System;
    setTimeout?: (fn: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    setInterval?: (fn: () => void, ms: number) => unknown;
    clearInterval?: (handle: unknown) => void;
    /** The clocks of the event history; by default `performance.now()` and `Date.now()`. */
    monotonic?: () => number;
    wall?: () => number;
}

interface TrackedConnection {
    status: string;
    deviceHandle?: string;
    platformHint?: string;
}

interface PeerTarget {
    peerId: string;
    hint: string;
}

type RecoveryScope =
    | { kind: 'host' }
    /** With [onlyActive], nothing is searched for a phone that is no longer an active peer. */
    | { kind: 'associated'; peer: PeerTarget; onlyActive: boolean }
    | { kind: 'link' };

interface Readiness {
    epoch: number;
    promise: Promise<boolean>;
}

/** A port that stayed open this long after `hello` proves its host. */
const HOST_PROOF_MS = 60_000;
/** How long a copy result or a notice stays. */
const MESSAGE_MS = 5_000;
/** How often the ages of live codes are redrawn. */
const AGE_TICK_MS = 10_000;
/** An unasked scan stop this close to the scan's limit is the limit itself, not the radio. */
const SCAN_END_SLACK_MS = 10_000;

function readySummary(event: ReadyEvent): ReadySummary {
    return {
        apiVersion: event.api_version,
        bridgeVersion: event.bridge_version,
        platform: event.platform,
        capabilities: [...event.capabilities],
    };
}

/**
 * The composition root's store-failure sink (OTP-11 design D6). It exists before the coordinator
 * — the first identity read can fail first — and reports the one mandated status on its own until
 * the fail-closed action is attached; afterwards that action owns both the status and the
 * termination. Exactly one status is emitted per repository failure episode.
 */
class StoreFailureSink {
    private action: (() => void) | null = null;

    constructor(private readonly onStatus: (status: TrustStatus) => void) {}

    attach(action: () => void): void {
        this.action = action;
    }

    detach(): void {
        this.action = null;
    }

    readonly invoke = (): void => {
        const action = this.action;
        if (action === null) this.onStatus('re-pair-required');
        else action();
    };
}

/**
 * The connector's installation-identity cache (OTP-11 design D6).
 *
 * The engine factory is synchronous, so it reads `current` from this cache. The first connect
 * (and every recovery attempt) loads it lazily, an explicit reset refreshes it from the repository
 * after the reset deleted the identity, and a new session open waits for any refresh still in
 * flight, so the deleted installation id is never served again. Reload and refresh publication are
 * serialized by an epoch: a reset always wins over a load that started before it.
 */
class InstallationIdentityCache {
    private value: Uint8Array | null = null;
    private epoch = 0;
    private refreshing: Promise<void> | null = null;
    /**
     * The reset-wide admission barrier (finding A/B). It is closed from the moment a reset begins,
     * before the reset's first await, so a session opened while a reset tears the store down and
     * rewrites it is never admitted with the identity a reset deletes and never slips past the
     * reset's `closeAll()` snapshot. Overlapping resets share it: it stays closed until the last
     * one has refreshed, and a reset that failed keeps every later open refused (the old identity
     * may still be durable).
     */
    private admission: Promise<void> | null = null;
    private releaseAdmission: (() => void) | null = null;
    /** How many resets currently hold admission closed. */
    private resets = 0;
    /** True after a reset the store did not confirm: every open is refused, not served stale. */
    private refused = false;

    constructor(private readonly read: () => Promise<Uint8Array>) {}

    /** The identity the synchronous engine factory signs with, or null when none is loaded. */
    get current(): Uint8Array | null {
        return this.value;
    }

    /** Loads once; a failed read leaves the cache empty so the caller fails closed. */
    async ensureLoaded(): Promise<void> {
        if (this.value !== null) return;
        await this.refresh();
    }

    /**
     * Waits for every reset in flight and for any refresh, then reports whether an open may be
     * admitted. Admission is released by `endReset()` once the last reset refreshed the identity;
     * a failed reset keeps `false` (and every open refused) until a later reset succeeds.
     */
    async settled(): Promise<boolean> {
        const admission = this.admission;
        if (admission !== null) await admission;
        if (this.refreshing !== null) await this.refreshing;
        return !this.refused;
    }

    /**
     * Closes admission for one reset and drops the cached identity. It runs synchronously before
     * the reset's first await: the deleted identity is never served to a session admitted during
     * the reset, and its epoch advance discards any load that started before the reset.
     */
    beginReset(): void {
        this.resets += 1;
        this.epoch += 1;
        this.value = null;
        if (this.admission !== null) return;
        this.admission = new Promise<void>((resolve) => {
            this.releaseAdmission = resolve;
        });
    }

    /**
     * Ends one reset. `succeeded` is false when the reset could not delete and refresh the
     * identity (the store may still hold it): every open is then refused until a later reset
     * succeeds. Admission stays closed while another reset is still in flight and is released
     * only after the last one finished successfully.
     */
    endReset(succeeded: boolean): void {
        this.refused = !succeeded;
        this.resets = Math.max(0, this.resets - 1);
        if (this.resets > 0) return;
        const release = this.releaseAdmission;
        this.admission = null;
        this.releaseAdmission = null;
        release?.();
    }

    /**
     * Invalidates and reloads the identity. A failed refresh leaves the cache empty and
     * propagates: the store cannot confirm an identity, so nothing may sign with the old one.
     */
    async refresh(): Promise<void> {
        this.epoch += 1;
        const epoch = this.epoch;
        this.value = null;
        const task = this.read().then((identity) => {
            // A later reset owns the cache; this load must not publish over its identity.
            if (this.epoch === epoch) this.value = identity;
        });
        this.refreshing = task;
        try {
            await task;
        } finally {
            if (this.refreshing === task) this.refreshing = null;
        }
    }
}

interface PullTimers {
    setTimeout: (fn: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
}

function timersOrGlobal(deps: ConnectorAppDeps): PullTimers {
    return {
        setTimeout: deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms)),
        clearTimeout:
            deps.clearTimeout ??
            ((handle) =>
                globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)),
    };
}

/** What the pairing link runs on: the app's injected timers and its monotonic clock. */
type LinkTimers = Partial<PullTimers> & {
    setInterval?: (fn: () => void, ms: number) => unknown;
    clearInterval?: (handle: unknown) => void;
    clock?: () => number;
};

function linkTimers(deps: ConnectorAppDeps): LinkTimers {
    return {
        ...sessionTimers(deps),
        ...(deps.setInterval === undefined ? {} : { setInterval: deps.setInterval }),
        ...(deps.clearInterval === undefined ? {} : { clearInterval: deps.clearInterval }),
        ...(deps.monotonic === undefined ? {} : { clock: deps.monotonic }),
    };
}

/** Only the injected timers, so that a session keeps its own defaults for the others. */
function sessionTimers(deps: ConnectorAppDeps): Partial<PullTimers> {
    return {
        ...(deps.setTimeout === undefined ? {} : { setTimeout: deps.setTimeout }),
        ...(deps.clearTimeout === undefined ? {} : { clearTimeout: deps.clearTimeout }),
    };
}

function createHistory(
    deps: ConnectorAppDeps,
    timers: PullTimers,
    onChange: () => void,
): OtpHistory {
    return new OtpHistory({
        monotonic: deps.monotonic ?? (() => performance.now()),
        wall: deps.wall ?? (() => Date.now()),
        ...timers,
        onChange,
    });
}

const NO_AUTOMATIC_COPY: AutomaticCopyPorts = {
    load: () => Promise.resolve(false),
    save: () => Promise.resolve(),
    copy: () => Promise.resolve(false),
    cancel: () => undefined,
};

/** How a full session ends when a record or its acknowledgement was lost on the way. */
const LOST_RECORD_REASONS: ReadonlySet<string> = new Set([
    'record_invalid',
    // Only a repeated push ends this way: a removal has its own stage.
    'close_after_reply',
    // A live phone sends a heartbeat every 60 s, so this silence means that it ended its side.
    'idle',
]);

export class ConnectorApp {
    private readonly controller: ConnectorControllerLike;
    private readonly view: ConnectorView;
    private readonly trustSource: TrustHintSource;
    private readonly repository: ChromeTrustRepository | null;
    private readonly proofs: ProofRegistry;
    readonly sessions: SessionManager | null;
    /** The OTP-11 coordinator; null when this connector has no trust wiring. */
    private readonly coordinator: (RevocationCoordinator & RemovalOperations) | null;
    private readonly removal: ReturnType<typeof createRemovalHandler> | null;
    /** Recent OTP events, in this page's memory only. */
    private readonly history: OtpHistory;
    /** Null when this connector has no trust wiring. */
    private readonly pulls: PullClient | null;
    private readonly identities: InstallationIdentityCache | null;
    private readonly storeFailure: StoreFailureSink | null;
    private readonly reconnect: ReconnectPolicy;
    /** Serializes reset bodies; admission is reserved per request before it queued. */
    private resetChain: Promise<void> = Promise.resolve();
    private readonly unsubscribers: (() => void)[] = [];
    private readonly userDisconnectHandles = new Set<string>();
    /** Full links that the user's disconnect is closing: their session ends before the link does. */
    private readonly leavingFull = new Set<string>();
    private readonly sessionFailedHandles = new Set<string>();
    /**
     * Handles the session manager holds open after a `removal_response` (design D4). Their
     * disappearance is intentional, so it schedules no automatic recovery. Start-only: the
     * manager never calls back when a hold ends, and a reset keeps the mark of a hold its
     * `closeAll()` snapshot did not select.
     */
    private readonly removalHoldHandles = new Set<string>();
    /** Full sessions this connector ended on a broken record sequence: their loss is repaired. */
    private readonly brokenRecordHandles = new Set<string>();
    /** Broken sessions in a row by peer id, without an answered pull between them. */
    private readonly brokenRecordCounts = new Map<string, number>();
    /**
     * Phones whose saved address goes once a scan runs: with the radio off the Windows host fails a
     * connect like a lost phone does, and only its scan says so.
     */
    private readonly doubtedAddresses = new Set<string>();
    private readonly connectionPeerTargets = new Map<string, PeerTarget>();
    private readonly phoneStates = new PhoneStates();
    /** Null when this connector has no trust wiring. */
    private directory: PhoneDirectory | null = null;
    private readonly connects: PhoneConnects;
    /** Links whose connect has not finished: their loss is that connect's outcome. */
    private readonly openingHandles = new Set<string>();
    private readonly clockTimers: PullTimers;
    private readonly now: () => number;
    /** A connect to an address waits here for a link that this side closed. */
    private readonly releases: LinkReleases;
    /** Looks for the radio again while the page says that it is off. */
    private readonly bluetooth: BluetoothWatch;
    /** Scan starts and stops of the page that wait for their answer. */
    private scanCalls = 0;
    private scanWaiters: (() => void)[] = [];
    /** True while the phones get their new round after Bluetooth came back. */
    private resuming = false;
    private searchTarget: SearchTarget | null = null;
    private searchByUser = false;
    /** The scan that the list of a search shows, also after it stopped (design D3). */
    private listScan: string | null = null;
    /** Set by Stop search: the open list is then left as it is. */
    private searchStopped = false;
    /** Tries the devices of a search itself, one at a time (design D4). */
    private readonly trials: SearchTrials;
    /** The scans of the last snapshot, to tell how one of them ended. */
    private lastScans: ReadonlyMap<string, ConnectorSnapshot['scans'][number]> = new Map();
    /** Set when a waiting phone's search has to wait for a scan to leave the snapshot. */
    private waitsForScans = false;
    /** The address of each connect that runs, so that no other phone is tried there. */
    private readonly connectingTo = new Map<string, string>();
    private userFailure: UserFailure | null = null;
    private mirror: HistoryMirror | null = null;
    private codesLoaded = false;
    private readonly system: System;
    private readonly copyText: (text: string) => Promise<void>;
    readonly automaticCopy: AutomaticCopy;
    private copyState: CopyState = null;
    private notice: Notice | null = null;
    /** Only the newest copy may show its result. */
    private copyAttempt = 0;
    private copyTimer: unknown = null;
    private noticeTimer: unknown = null;
    private ageTimer: unknown = null;
    /** Set by `hello`: only a port that answered it clears the codes when it ends. */
    private portWasReady = false;
    private rememberedTimer: unknown = null;
    /** True while the links of the page or host before this one may still be up. */
    private oldLinks = false;
    private oldLinksTimer: unknown = null;
    private proofTimer: unknown = null;
    private readonly recoveryEpochs = new Map<string, number>();
    private trackedConnections = new Map<string, TrackedConnection>();
    private devices: readonly { handle: string; label: string }[] = [];
    private pairingLink: PairingLink | null = null;
    private pairingEnded = false;
    // Invalidates an enrollment startup still awaiting its transport. A cancel,
    // a tab/host teardown and a replacement start each advance this generation,
    // so a startup that resolves later disposes its link instead of installing a
    // link nobody owns.
    private pairingAttempt = 0;
    // Invalidates a startup still awaiting its transport on a trust teardown (fail-closed or
    // reset). It is not the attempt generation: the abort path is non-destructive and must not
    // be mistaken for a cancellation, which deletes the pending record.
    private pairingAbort = 0;
    // An enrollment connection is not a session: its disappearance must never
    // schedule reconnect recovery.
    private pairingHandles = new Set<string>();
    private readonly pairingFlow = new PairingFlow();
    /** Phones the user removed: whatever ends late for one of them does nothing. */
    private readonly removedPeers = new Set<string>();
    /** Removals per phone: a connect that began before one stays stale after the mark is lifted. */
    private readonly removalCounts = new Map<string, number>();
    /** Removals that ended: a new pairing may store these phones again. */
    private readonly settledRemovals = new Set<string>();
    /** One per code the user submits in the page's pairing; a late end of an older one is ignored. */
    private pairingRun = 0;
    private trustState: TrustStatus = 'ok';

    private phase: ConnectorPhase = 'starting';
    private ready: ReadySummary | null = null;
    private failure: FailureLike | null = null;
    private macPermissionDenied = false;
    private shuttingDown = false;
    private disposed = false;
    private started = false;
    private session = 0;
    private portGeneration = 0;
    private ignoreUserClose = 0;
    private readiness: Readiness | null = null;
    private readonly timers: LinkTimers;

    constructor(deps: ConnectorAppDeps) {
        this.controller = deps.controller;
        this.view = deps.view;
        this.timers = linkTimers(deps);
        const session = deps.session;
        this.proofs = new ProofRegistry();
        const pullTimers = timersOrGlobal(deps);
        this.clockTimers = pullTimers;
        this.connects = new PhoneConnects(pullTimers);
        this.now = deps.monotonic ?? (() => performance.now());
        this.releases = new LinkReleases({
            now: this.now,
            setTimeout: pullTimers.setTimeout,
        });
        this.trials = new SearchTrials({
            wanted: () => this.wantedPhones(),
            devices: () =>
                searchDevices(
                    this.controller.snapshot(),
                    this.listScan,
                    new Set(this.connectionPeerTargets.keys()),
                ),
            taken: (peerId) => this.takenAddresses(peerId),
            connect: (peerId, deviceHandle) => this.tryDevice(peerId, deviceHandle),
            onChange: () => this.render(),
        });
        this.bluetooth = new BluetoothWatch({
            ...pullTimers,
            check: () => this.checkBluetooth(),
        });
        this.history = createHistory(deps, pullTimers, () => this.historyChanged());
        this.copyText = deps.copyText ?? ((text) => navigator.clipboard.writeText(text));
        this.mirror = createMirror(deps, this.history);
        this.codesLoaded = this.mirror === null;
        this.system = deps.system ?? 'other';
        this.automaticCopy = new AutomaticCopy({
            ports: deps.automaticCopy ?? NO_AUTOMATIC_COPY,
            held: (event) => this.history.wallExpiry(event),
            newId: () => crypto.randomUUID(),
            onChange: () => this.render(),
            onSaveFailed: (on) => this.showNotice({ kind: 'setting_not_saved', on }),
            ...pullTimers,
        });
        // Built before the trust wiring: a store failure observed while the repository or the
        // coordinator is being created still reaches a policy and a render.
        this.reconnect = new ReconnectPolicy({
            setTimeout: deps.setTimeout,
            clearTimeout: deps.clearTimeout,
            onAttempt: (attempt) => this.attemptRecovery(attempt),
            onChange: () => this.render(),
            onExhausted: (key) => void this.onExhausted(key),
        });
        if (session === undefined) {
            this.repository = null;
            this.sessions = null;
            this.coordinator = null;
            this.removal = null;
            this.pulls = null;
            this.identities = null;
            this.storeFailure = null;
            this.trustSource = deps.trustSource ?? createChromeTrustHintSource();
        } else {
            // One repository per connector lifetime. Its verifier forwards to the
            // manager's stage-bound verifier for `phone_active`/`authenticated`, and to
            // the session-bound proof registry for the activation `complete` stage; until
            // the manager exists, except for a pairing proof, every authentication is
            // refused.
            const holder: { verify: AuthenticationVerifier } = { verify: async () => false };
            const proofs = this.proofs;
            // The sink exists before the repository does: a failure of the very first identity
            // read is routed exactly like any later one (design D6).
            const sink = new StoreFailureSink((status) => this.reportTrustStatus(status));
            this.storeFailure = sink;
            const repository = session.createRepository(
                (peer, stage, proof) =>
                    stage === 'complete' && proofs.consume(peer.installationId, stage, proof)
                        ? Promise.resolve(true)
                        : holder.verify(peer, stage, proof),
                proofs,
                sink.invoke,
            );
            const identities = new InstallationIdentityCache(async () =>
                bytes((await repository.identity()).installationId, 16),
            );
            this.identities = identities;
            const manager = new SessionManager(
                deps.controller,
                repository,
                (handle, peerId) => {
                    const identity = identities.current;
                    if (identity === null) throw new Error('installation identity unavailable');
                    const engine = session.createEngineDeps(
                        handle,
                        peerId,
                        identity,
                        repository,
                        proofs,
                    );
                    const removal = this.removal;
                    // The removal handler is part of production composition, not only debug
                    // builds (design D4): an authorized removal record must never fail closed.
                    const pulls = this.pulls;
                    return removal === null || pulls === null
                        ? engine
                        : {
                              ...engine,
                              handler: composeHandlers(
                                  engine.handler,
                                  removal,
                                  pulls.handlerFor(handle, peerId),
                              ),
                          };
                },
                () => deps.controller.portGeneration,
                sessionTimers(deps),
                (sessionId) => this.proofs.revoke(sessionId),
                // The coordinator selects a live enrollment link by its bound peer id only.
                () => this.pairingLinks(),
                // A responder's reply-then-close hold is intentional; mark the handle so its
                // disappearance never schedules a reconnect.
                (handle) => this.removalHoldHandles.add(handle),
                (handle, reason, removing) => this.onSessionEnded(handle, reason, removing),
            );
            holder.verify = manager.verifier;
            this.repository = repository;
            this.sessions = manager;
            this.pulls = this.createPullClient(manager, pullTimers);
            const coordinator = createRevocationCoordinator({
                repo: repository,
                sessions: manager,
                onStatus: (status) => this.reportTrustStatus(status),
                historyCleanup: (peerId) => {
                    this.history.removePhone(peerId);
                    this.syncPhones();
                },
            });
            this.coordinator = coordinator;
            this.directory = new PhoneDirectory(
                () => coordinator.peers(),
                () => this.render(),
            );
            // Late binding: the manager exists before the coordinator it hands to the handler.
            this.removal = createRemovalHandler(coordinator);
            // A store failure observed anywhere — lookup, authentication, pairing, activation
            // or the coordinator — terminates everything and reports the one status.
            sink.attach(() => this.failClosed());
            this.trustSource = deps.trustSource ?? createChromeTrustHintSource(repository);
        }
    }

    private createPullClient(manager: SessionManager, timers: PullTimers): PullClient {
        return new PullClient({
            history: this.history,
            send: (handle, type, body) => manager.sendApplication(handle, type, body),
            close: (handle) => manager.close(handle),
            onChange: () => this.render(),
            onFailed: (handle) => this.onPullFailed(handle),
            onAnswered: (handle) => this.onPullAnswered(handle),
            onCopyable: (event) => void this.automaticCopy.offer(event),
            ...timers,
        });
    }

    /**
     * Marks the loss of a full session that ended on a lost record or a silent phone, so it is
     * reconnected although this connector closed the link itself. Never for a session that
     * waited for a removal response: that response may be the record that showed the gap.
     */
    private onSessionEnded(handle: string, reason: string, removing: boolean): void {
        const full = this.pulls?.has(handle) === true;
        const silent = this.pulls?.sessionClosed(handle, reason) === true;
        if (!(silent || LOST_RECORD_REASONS.has(reason)) || !full || removing) return;
        const peerId = this.connectionPeerTargets.get(handle)?.peerId;
        if (peerId === undefined) return;
        const count = this.brokenRecordCounts.get(peerId) ?? 0;
        if (count >= RECONNECT_MAX_ATTEMPTS) return;
        this.brokenRecordCounts.set(peerId, count + 1);
        this.brokenRecordHandles.add(handle);
    }

    private onPullAnswered(handle: string): void {
        const peerId = this.connectionPeerTargets.get(handle)?.peerId;
        if (peerId !== undefined) this.brokenRecordCounts.delete(peerId);
    }

    private onPullFailed(handle: string): void {
        // Marked before the failure shows, so this link's loss schedules no reconnect.
        this.sessionFailedHandles.add(handle);
        if (this.disposed) return;
        const peerId = this.connectionPeerTargets.get(handle)?.peerId;
        if (peerId === undefined) {
            this.applyFailure(synthesizePullFailed());
            return;
        }
        this.phoneStates.heldBack.add(peerId);
        this.phoneStates.fail(peerId, 'phone', synthesizePullFailed());
        this.render();
    }

    /** The paired phones and what the page knows about each; wording is the view model's. */
    phoneFacts(): readonly PhoneFacts[] {
        const sessions = this.pullSessions();
        return this.phoneStates.facts(this.directory?.phones ?? [], (peerId) => {
            const handle = this.handleOf(peerId);
            const cycle = this.reconnect.statusFor(`peer:${peerId}`);
            return {
                connectionHandle: handle,
                sessionFull:
                    handle !== null && (sessions.has(handle) || this.leavingFull.has(handle)),
                // A try is part of the search: the row keeps saying that it searches.
                connecting:
                    this.connects.inFlight(peerId) &&
                    !(this.trials.peerId === peerId && this.isSearchedFor(peerId)),
                reconnecting: cycle.scheduled || cycle.inFlight,
                searching: this.isSearchedFor(peerId),
                removing:
                    this.removedPeers.has(peerId) ||
                    (handle !== null && this.sessions?.removalPending(handle) === true),
                chooseConnect: this.phoneStates.chooseConnect.has(peerId),
            };
        });
    }

    /** The panel shows the tries of the phone that it searches for, not those of another one. */
    private searchedTrials() {
        const target = this.searchTarget;
        return this.trials.states(target?.kind === 'phone' ? target.peerId : '');
    }

    private isSearchedFor(peerId: string): boolean {
        return this.searchTarget?.kind === 'phone' && this.searchTarget.peerId === peerId;
    }

    /** The phones that the open search may try a device for: the searched one, then those that wait. */
    private wantedPhones(): readonly string[] {
        const target = this.searchTarget;
        if (target?.kind !== 'phone' || this.searchStopped) return [];
        if (!this.canRunBleAction() || this.isPairing() || !this.startedScan()) return [];
        if (!this.canTry(target.peerId)) return [];
        const waiting = [...this.phoneStates.waiting].filter(
            (each) => each !== target.peerId && this.canTry(each) && this.mayStartWaiting(each),
        );
        return [target.peerId, ...waiting];
    }

    /** True for a paired phone with no link and no connect. */
    private canTry(peerId: string): boolean {
        const phone = this.directory?.phones.find((each) => each.installationId === peerId);
        if (phone === undefined || !isActiveFamily(phone.state)) return false;
        if (this.removedPeers.has(peerId) || this.connects.inFlight(peerId)) return false;
        return this.handleOf(peerId) === null;
    }

    /** The saved, linked and connecting addresses of the other phones. */
    private async takenAddresses(peerId: string): Promise<ReadonlySet<string>> {
        const owned = [
            ...(await this.savedAddresses()),
            ...this.connectionPeerTargets.values(),
            ...[...this.connectingTo].map(([other, hint]) => ({ peerId: other, hint })),
        ];
        return new Set(owned.filter((each) => each.peerId !== peerId).map((each) => each.hint));
    }

    private handleOf(peerId: string): string | null {
        for (const [handle, target] of this.connectionPeerTargets) {
            if (target.peerId === peerId) return handle;
        }
        return null;
    }

    private refreshPhones(): void {
        void this.directory?.refresh().catch(() => undefined);
    }

    /** Reads the list again after a change of the store, and closes a search for a gone phone. */
    private syncPhones(): void {
        void this.directory
            ?.refresh()
            .then(() => this.dropSearchForGonePhone())
            .catch(() => undefined);
    }

    private async dropSearchForGonePhone(): Promise<void> {
        const target = this.searchTarget;
        if (target?.kind !== 'phone' || this.directory?.find(target.peerId) !== undefined) return;
        await this.closeSearch();
    }

    private armRemembered(): void {
        this.cancelRemembered();
        this.rememberedTimer = this.clockTimers.setTimeout?.(() => {
            this.rememberedTimer = null;
            void this.connectRemembered();
        }, 0);
    }

    private awaitOldLinks(): void {
        this.cancelTimer(this.oldLinksTimer);
        this.oldLinks = true;
        this.oldLinksTimer = this.clockTimers.setTimeout?.(() => {
            this.oldLinks = false;
        }, RELEASE_DELAY_MS);
    }

    private cancelRemembered(): void {
        if (this.rememberedTimer === null) return;
        this.clockTimers.clearTimeout?.(this.rememberedTimer);
        this.rememberedTimer = null;
    }

    /** One `peer:` cycle for each remembered phone that is free to connect. */
    private async connectRemembered(): Promise<void> {
        const epoch = this.portGeneration;
        const token = this.session;
        const stale = (): boolean =>
            this.disposed || epoch !== this.portGeneration || token !== this.session;
        const peers = await this.savedAddresses();
        if (stale()) return;
        if (peers.length > 0) this.awaitOldLinks();
        for (const peer of peers) this.scheduleRemembered(peer, epoch);
        this.render();
        // Which phones have no address is known from the stored records.
        await this.directory?.refresh().catch(() => undefined);
        if (stale()) return;
        for (const peerId of this.phonesWithoutAddress(peers)) this.offerSearch(peerId);
        this.render();
    }

    private phonesWithoutAddress(saved: readonly PeerHint[]): string[] {
        const addressed = new Set(saved.map((peer) => peer.peerId));
        return (this.directory?.phones ?? [])
            .filter((phone) => isActiveFamily(phone.state))
            .map((phone) => phone.installationId)
            .filter((peerId) => !addressed.has(peerId) && this.isFreeToConnect(peerId));
    }

    private isFreeToConnect(peerId: string): boolean {
        if (this.phoneStates.heldBack.has(peerId) || this.handleOf(peerId) !== null) return false;
        return !this.connects.inFlight(peerId);
    }

    private async savedAddresses(): Promise<readonly PeerHint[]> {
        try {
            return await this.trustSource.activePeers();
        } catch {
            // A denied or unavailable trust read is not authentication: no phone is remembered.
            return [];
        }
    }

    private scheduleRemembered(peer: PeerHint, epoch: number): void {
        const { peerId, hint } = peer;
        if (!this.isFreeToConnect(peerId) || this.isSearchedFor(peerId)) return;
        const key = `peer:${peerId}`;
        const target: ReconnectTarget = { kind: 'hint', peerId, hint };
        // A reload or a host restart leaves the old links up for a few seconds.
        if (this.reconnect.schedule(key, target, { firstDelayMs: RELEASE_DELAY_MS })) {
            this.recoveryEpochs.set(key, epoch);
            this.phoneStates.endCycle(peerId);
            this.phoneStates.stopWaiting(peerId);
        }
    }

    /** The host proved itself: its allowance starts anew. */
    private proveHost(): void {
        this.cancelProof();
        this.reconnect.noteSuccess('host');
    }

    private armProof(): void {
        this.cancelProof();
        if (!this.reconnect.hasCycle('host')) return;
        this.proofTimer = this.clockTimers.setTimeout?.(() => {
            this.proofTimer = null;
            this.proveHost();
        }, HOST_PROOF_MS);
    }

    private cancelProof(): void {
        if (this.proofTimer === null) return;
        this.clockTimers.clearTimeout?.(this.proofTimer);
        this.proofTimer = null;
    }

    async start(): Promise<void> {
        if (this.started || this.disposed) return;
        this.started = true;
        this.unsubscribers.push(
            this.controller.onChange((snapshot) => this.handleChange(snapshot)),
        );
        this.unsubscribers.push(
            this.controller.onFailure((failure) => this.handleFailure(failure)),
        );
        this.unsubscribers.push(
            this.controller.onWireError((event) => this.handleWireError(event)),
        );
        this.unsubscribers.push(this.controller.onClose((close) => this.handleClose(close)));
        this.unsubscribers.push(
            this.view.onAction((action) => {
                void this.handleAction(action);
            }),
        );
        const typed = this.view.onPairingCode?.((code) => void this.submitPairingCode(code));
        if (typed !== undefined) this.unsubscribers.push(typed);
        // Reading the phones for the stored codes creates the installation identity on a first
        // run. It is not awaited: the bridge does not wait for the store.
        void this.mirror?.load(() => this.knownPhones()).finally(() => this.noteCodesRead());
        void this.automaticCopy.load();
        await this.restartHost(false);
    }

    private async knownPhones(): Promise<ReadonlySet<string>> {
        const phones = (await this.directory?.refresh()) ?? [];
        const active = phones.filter((phone) => isActiveFamily(phone.state));
        return new Set(active.map((phone) => phone.installationId));
    }

    /** The end of the page: the stored codes stay for the next one. */
    stopCodes(): void {
        this.mirror?.stop();
    }

    private noteCodesRead(): void {
        this.codesLoaded = true;
        this.render();
    }

    private historyChanged(): void {
        this.automaticCopy.retain();
        this.render();
        this.mirror?.changed();
        this.armAgeTick();
    }

    /** While a code is live, its age and its remaining time are redrawn every 10 s. */
    private armAgeTick(): void {
        if (this.disposed || this.history.live().length === 0) {
            this.ageTimer = this.cancelTimer(this.ageTimer);
            return;
        }
        this.ageTimer ??= this.clockTimers.setTimeout?.(() => {
            this.ageTimer = null;
            this.render();
            this.armAgeTick();
        }, AGE_TICK_MS);
    }

    private cancelTimer(timer: unknown): null {
        if (timer !== null) this.clockTimers.clearTimeout?.(timer);
        return null;
    }

    /** Called in the task of the click: nothing is awaited before the clipboard. */
    private async copyCode(key: string): Promise<void> {
        const found = this.history.live().find((each) => eventKey(each.event) === key);
        if (found === undefined) {
            this.showNotice({ kind: 'code_expired' });
            return;
        }
        const attempt = ++this.copyAttempt;
        let result: 'copied' | 'failed' = 'copied';
        try {
            await this.copyText(found.event.code);
        } catch {
            result = 'failed';
        }
        if (attempt !== this.copyAttempt || this.disposed) return;
        if (result === 'copied') this.automaticCopy.copiedByHand();
        this.showCopy({ key, result });
    }

    private showCopy(state: CopyState): void {
        this.copyTimer = this.cancelTimer(this.copyTimer);
        this.copyState = state;
        this.copyTimer = this.clockTimers.setTimeout?.(() => {
            this.copyTimer = null;
            this.copyState = null;
            this.render();
        }, MESSAGE_MS);
        this.render();
    }

    private chooseAutomaticCopy(on: boolean): Promise<void> {
        // A failed save of an earlier choice would contradict this one.
        if (this.notice?.kind === 'setting_not_saved') {
            this.noticeTimer = this.cancelTimer(this.noticeTimer);
            this.notice = null;
            this.render();
        }
        return this.automaticCopy.set(on);
    }

    private showNotice(notice: Notice): void {
        this.noticeTimer = this.cancelTimer(this.noticeTimer);
        this.notice = notice;
        this.noticeTimer = this.clockTimers.setTimeout?.(() => {
            this.noticeTimer = null;
            this.notice = null;
            this.render();
        }, MESSAGE_MS);
        this.render();
    }

    private async loadInstallationIdentity(): Promise<void> {
        const identities = this.identities;
        if (identities === null || identities.current !== null) return;
        try {
            await identities.ensureLoaded();
        } catch {
            // Trust storage unavailable: every connect fails closed with the
            // generic authentication failure instead of signing with an
            // unknown identity.
        }
    }

    async handleAction(action: ConnectorAction): Promise<void> {
        if (this.disposed) return;
        // The next action of the user replaces what the last one reported.
        if (action.type !== 'refresh_codes') this.userFailure = null;
        switch (action.type) {
            case 'search':
                this.searchStopped = false;
                this.forgetStoppedList();
                this.trials.reset();
                await this.runScan();
                return;
            case 'stop_scan':
                this.searchStopped = true;
                await this.runStopScan(action.handle);
                return;
            case 'connect':
                await this.runChoice(action.deviceHandle, action.peerId);
                return;
            case 'connect_phone':
                await this.runConnectPhone(action.peerId);
                return;
            case 'copy_code':
                await this.copyCode(action.key);
                return;
            case 'set_automatic_copy':
                await this.chooseAutomaticCopy(action.on);
                return;
            case 'close_search':
                await this.closeUserSearch();
                return;
            case 'open_pairing':
                await this.openPairing();
                return;
            case 'close_pairing':
                await this.closePairing();
                return;
            case 'remove_phone':
                await this.removePhone(action.peerId);
                return;
            case 'reset_pairing':
                await this.resetPairing();
                return;
            case 'disconnect':
                await this.runDisconnect(action.connectionHandle);
                return;
            case 'refresh_codes':
                // The outcome is shown on the row; a failure has its own report.
                await this.pullRecent(action.connectionHandle).catch(() => undefined);
                return;
            case 'retry':
                await this.restartHost(true);
                return;
            case 'shutdown':
                await this.runShutdown();
                return;
        }
    }

    /**
     * Starts the OTP-10 enrollment flow over the BLE link. The flow is not a
     * `SessionManager` session: it owns its own `PairingLink`, and the connector
     * tab teardown (`dispose`) is what closes the core handle and deletes this
     * enrollment's pending record (OTP2-STA-010d).
     */
    startPairing(deviceHandle: string, code: string): Promise<boolean> {
        return this.runPairing(deviceHandle, code, false);
    }

    /** `forFlow`: the page's pairing shows its own failure and reacts to the end of the link. */
    private async runPairing(
        deviceHandle: string,
        code: string,
        forFlow: boolean,
    ): Promise<boolean> {
        if (this.disposed || this.shuttingDown) return false;
        const repository = this.repository;
        if (repository === null) {
            this.pairingRefused(forFlow);
            return false;
        }
        // Own this attempt before the teardown await: a cancel, teardown, replacement or trust
        // teardown that runs during it must make this startup stale.
        const attempt = this.nextPairingAttempt();
        // The abort mark distinguishes a trust teardown (which keeps the durable record) from a
        // user or connector-context cancellation (which deletes it).
        const abortMark = this.pairingAbort;
        const aborted = (): boolean => this.pairingAbort !== abortMark;
        if (!(await this.admitPairing(attempt, forFlow))) return false;
        this.liftSettledRemovals();
        this.pairingEnded = false;
        try {
            const link = await PairingLink.start({
                controller: this.controller,
                repo: repository,
                proofs: this.proofs,
                code,
                deviceHandle,
                // Every await inside `start` re-checks this: a cancel, teardown or
                // replacement during startup must stop it before it processes an
                // offer or releases `pB`.
                isCancelled: () => !this.isPairingAttemptLive(attempt),
                // A fail-closed recovery or a reset stops the startup without deleting any
                // durable record; `PairingLink` then terminates instead of disposing.
                isAborted: aborted,
                // The link's tick and its post-ack hold run on the app's injected timers, so no
                // test or production path waits on a wall clock it does not own.
                ...this.timers,
                // Register the handle from the connected event, before the first
                // send: a link lost during start must never look like a session.
                onConnected: (connectionHandle) => {
                    this.pairingHandles.add(connectionHandle);
                },
                onEnded: () => this.notePairingEnded(attempt, forFlow),
            });
            if (!this.isPairingAttemptLive(attempt)) {
                await this.discardStartup(link, attempt, aborted());
                return false;
            }
            this.pairingLink = link;
            // A link that stopped during its start reported that before it was installed.
            if (forFlow && this.pairingEnded) void this.finishPairing();
            return true;
        } catch {
            const live = this.isPairingAttemptLive(attempt);
            this.dropPairing(attempt);
            if (live) this.pairingRefused(forFlow);
            return false;
        }
    }

    /** Ends the previous enrollment and waits out a reset; false when this one must not start. */
    private async admitPairing(attempt: number, forFlow: boolean): Promise<boolean> {
        await this.teardownPairing();
        if (!this.isPairingAttemptLive(attempt)) return this.dropPairing(attempt);
        // A reset owns the trust store until it has discarded it and refreshed the identity. A
        // startup begun during one waits here and installs nothing while it runs (finding 3):
        // otherwise its link would be absent from `closeAll()`'s snapshot and would survive the
        // reset, persisting enrollment state under the identity the reset deleted.
        const identities = this.identities;
        if (identities === null) return true;
        const admitted = await identities.settled();
        // Recheck ownership after waiting: an abort, a cancel, a replacement or a tab
        // teardown during the wait must stop this startup before it installs a link.
        if (!this.isPairingAttemptLive(attempt)) return this.dropPairing(attempt);
        if (admitted) return true;
        // The store may still hold the identity a failed reset could not discard: no
        // enrollment may start with it.
        this.pairingEnded = true;
        this.pairingRefused(forFlow);
        return false;
    }

    /** A startup that is not installed leaves the current attempt ended; always false. */
    private dropPairing(attempt: number): false {
        if (attempt === this.pairingAttempt) this.pairingEnded = true;
        return false;
    }

    private pairingRefused(forFlow: boolean): void {
        if (!forFlow) this.applyFailure(synthesizeAuthenticationFailed());
    }

    /** Never installs a link for an attempt the connector no longer owns. */
    private async discardStartup(
        link: PairingLink,
        attempt: number,
        aborted: boolean,
    ): Promise<void> {
        this.dropPairing(attempt);
        // Abort is non-destructive: only the handle and the core are released.
        if (aborted) await link.terminate();
        else await link.dispose();
        // A disconnect that already left the controller snapshot was consumed by
        // `handleChange`; otherwise keep the registration so a later removal of an ambiguous
        // link never schedules recovery.
        const tracked = this.controller
            .snapshot()
            .connections.some((connection) => connection.handle === link.connectionHandle);
        if (!tracked) this.pairingHandles.delete(link.connectionHandle);
    }

    private notePairingEnded(attempt: number, forFlow: boolean): void {
        // A superseded attempt must not end the current one.
        if (attempt !== this.pairingAttempt) return;
        this.pairingEnded = true;
        if (forFlow && this.pairingLink !== null) void this.finishPairing();
    }

    get pairingView(): PairingView {
        return this.pairingFlow.view;
    }

    private async openPairing(): Promise<void> {
        if (!this.canRunBleAction() || this.pairingFlow.view.step === 'running') return;
        this.trials.cancelChoice();
        // Closing the panel goes back to the search that it replaces.
        const replaced = this.searchTarget;
        if (replaced?.kind === 'phone') this.phoneStates.wait(replaced.peerId, true);
        this.pairingFlow.start();
        await this.openSearch({ kind: 'pair' }, true);
    }

    private choosePairingDevice(deviceHandle: string): void {
        const device = this.devices.find((each) => each.handle === deviceHandle);
        this.pairingFlow.choose(deviceHandle, device?.label ?? '');
        this.render();
    }

    /** The code goes to the enrollment only: never into an action, a model or a report. */
    async submitPairingCode(code: string): Promise<void> {
        const deviceHandle = this.pairingFlow.deviceHandle;
        const accepted = this.pairingFlow.accept(code);
        this.render();
        if (!accepted || deviceHandle === null) return;
        const run = ++this.pairingRun;
        // A try or a choice may hold the link that the enrollment needs.
        await this.trials.idle();
        await this.releases.free(this.addressOf({ deviceHandle }));
        // A cancel or a lost port during the wait already said what happened.
        if (run !== this.pairingRun || this.pairingFlow.view.step !== 'running') return;
        const started = await this.runPairing(deviceHandle, code, true);
        if (!started && run === this.pairingRun) this.failPairing();
    }

    private failPairing(): void {
        if (this.pairingFlow.view.step !== 'running') return;
        this.pairingFlow.fail();
        this.render();
        this.syncPhones();
        void this.closeSearch();
    }

    /** The flow's link ended: a completed activation connects the phone, anything else failed. */
    private async finishPairing(): Promise<void> {
        const link = this.pairingLink;
        const deviceHandle = this.pairingFlow.deviceHandle;
        if (link === null || deviceHandle === null) return;
        const run = this.pairingRun;
        const peerId = link.completedPeerId();
        const phone = peerId === undefined ? undefined : await this.pairedPhone(peerId);
        // A cancel or a lost port during the read already said what happened.
        if (this.pairingFlow.view.step !== 'running' || run !== this.pairingRun) return;
        if (phone === undefined) {
            this.failPairing();
            return;
        }
        this.pairingFlow.paired(phone.label, shortFingerprint(phone.fingerprint));
        this.removedPeers.delete(phone.installationId);
        this.takeOver(phone.installationId);
        this.render();
        void this.closeSearch();
        // Pairing stands when this fails: the phone's row says why and offers Connect.
        const after = { afterMs: RELEASE_DELAY_MS };
        await this.connectAt(phone.installationId, { deviceHandle }, after);
    }

    private async pairedPhone(peerId: string): Promise<PeerSummary | undefined> {
        const phones = await this.directory?.refresh().catch(() => undefined);
        return phones?.find((phone) => phone.installationId === peerId);
    }

    private async closePairing(): Promise<void> {
        if (this.pairingFlow.view.step === 'running') {
            // A cancel after the activation completed leaves the phone paired.
            const paired = this.pairingLink?.completedPeerId();
            if (paired !== undefined) this.removedPeers.delete(paired);
            await this.cancelPairing();
        }
        this.pairingFlow.close();
        this.render();
        this.syncPhones();
        await this.closeSearch();
        this.offerWaiting();
    }

    /** A link lost before the activation completed will answer nothing more. */
    private notePairingLost(handle: string): void {
        const link = this.pairingLink;
        if (this.pairingFlow.view.step !== 'running' || link === null) return;
        if (link.connectionHandle !== handle || link.completedPeerId() !== undefined) return;
        void link.terminate();
    }

    private endPairingWithPort(): void {
        this.pairingFlow.fail();
        if (this.pairingFlow.busy) this.pairingFlow.close();
        this.syncPhones();
    }

    /** Starts a new enrollment generation, invalidating every pending startup. */
    private nextPairingAttempt(): number {
        this.pairingAttempt += 1;
        return this.pairingAttempt;
    }

    private isPairingAttemptLive(attempt: number): boolean {
        return attempt === this.pairingAttempt && !this.disposed && !this.shuttingDown;
    }

    /** True once the current enrollment link stopped (success, failure or cancel). */
    get pairingFinished(): boolean {
        return this.pairingEnded;
    }

    /** The debug panel's state readout; never contains the six-digit code. */
    get pairingState(): { phase: string; finished: boolean; fingerprint?: string } {
        if (this.pairingLink === null) return { phase: 'idle', finished: this.pairingEnded };
        const machine = this.pairingLink.machine;
        const fingerprint = machine.fingerprint();
        return {
            phase: machine.state,
            // The machine's terminal state counts: a held link has already finished the
            // enrollment even though its transport is still open for the phone's close.
            finished: this.pairingEnded || machine.closed,
            ...(fingerprint === undefined ? {} : { fingerprint }),
        };
    }

    /** Discovered phones for the debug panel; the extension-owned search fills this. */
    get pairingDevices(): readonly { handle: string; label: string }[] {
        return this.devices;
    }

    /**
     * The read-only peer listing of design D5. It is computed fresh on every call and carries no
     * key material, platform hint or native handle.
     */
    peerSummaries(): Promise<PeerSummary[]> {
        const coordinator = this.coordinator;
        return coordinator === null ? Promise.resolve([]) : coordinator.peers();
    }

    /** The single trust status a surface may show (design D6); fail-closed sets it to re-pair. */
    get trustStatus(): TrustStatus {
        return this.trustState;
    }

    /** Local revocation through the coordinator (design D2/D8): delete, then close that peer. */
    async revokePeer(peerId: string): Promise<void> {
        await this.requireCoordinator().revoke(peerId);
        this.refreshPhones();
    }

    /**
     * Mutual removal over OTP2-REC-013 (design D4). `kept-not-connected` means this endpoint has
     * no full session of that peer; only a validated response deletes the local record.
     */
    removePeer(peerId: string): Promise<RemovalResult> {
        const coordinator = this.requireCoordinator();
        const full = this.sessions
            ?.authenticatedSessions()
            .find((each) => each.peerId === peerId && each.sessionClass === SessionClass.FULL);
        const pulls = this.pulls;
        // The phone answers in order, so an unanswered pull goes first.
        const remove = (): Promise<RemovalResult> => {
            const result = coordinator.removeMutually(peerId);
            // The row's refresh button follows the pending removal, both ways.
            const update = (): void => {
                this.refreshPhones();
                this.render();
            };
            void result.then(update, update);
            update();
            return result;
        };
        if (full === undefined || pulls?.state(full.handle)?.kind !== 'pulling') return remove();
        return pulls.settled(full.handle).then(remove);
    }

    /**
     * Asks one full session for its recent events again. Refused while that link waits for a
     * removal answer.
     */
    pullRecent(handle: string): Promise<PullOutcome> {
        if (this.pulls === null || this.sessions?.removalPending(handle) === true) {
            return Promise.reject(new Error('pull: no full session'));
        }
        return this.pulls.pull(handle);
    }

    /** Drops the events whose lifetime passed while no timer could run. */
    purgeHistory(): void {
        this.history.purge();
    }

    /**
     * The fail-closed action of design D6, also used by the store-failure sink: a pairing startup
     * still awaiting its transport is aborted non-destructively, then the coordinator terminates
     * every session and enrollment link and reports the one "re-pair required" status. It never
     * deletes trust and never starts a reset.
     */
    failClosed(): void {
        this.history.clear();
        this.abortPairingStartup();
        const coordinator = this.coordinator;
        if (coordinator === null) {
            this.reportTrustStatus('re-pair-required');
            return;
        }
        coordinator.failClosed();
    }

    /**
     * The explicit, user-only identity reset (design D6): abort any pairing startup still awaiting
     * its transport, terminate every enrollment link and session, discard the stored trust through
     * the repository's own reset, and refresh the identity cache from the repository before this
     * resolves. A failed refresh propagates, so the deleted installation id is never served again.
     *
     * Admission is closed and the cached identity dropped before the first await: a connect that
     * completes during the teardown or the repository reset waits for this method, then opens with
     * the refreshed identity (or is refused), so it can neither sign with the deleted identity nor
     * miss `closeAll()`'s snapshot.
     *
     * A completed reset is also the one recovery from a latched "re-pair required": once the
     * deletions ran and the identity cache was refreshed, nothing is left to re-pair, so `ok` is
     * published while this body still owns the serialized reset section (the same rule as the
     * Android coordinator). A failing reset publishes `re-pair-required` itself before throwing:
     * a reset can fail outside the repository's store-failure reporting (for example a coordinator
     * error before its transaction), and an earlier `ok` from an overlapping reset must never
     * stand while admission is refused.
     */
    async resetTrust(): Promise<void> {
        this.history.clear();
        this.abortPairingStartup();
        const coordinator = this.coordinator;
        const identities = this.identities;
        if (coordinator === null || identities === null) return;
        // Reserve admission synchronously for this request, then run the reset bodies one at a
        // time. Overlapping requests therefore share the barrier and admission stays closed until
        // the last one refreshed the identity (finding B), while a failure never releases another
        // request's hold and keeps every later open refused (finding A).
        identities.beginReset();
        const run = async (): Promise<void> => {
            try {
                await coordinator.reset();
                await identities.refresh();
            } catch (error) {
                // Published even when the failure never reached the repository's own reporting,
                // and before admission is released, so no surface keeps a stale `ok` while every
                // later open is refused. The repository may already have published the same value
                // for a store failure observed during the reset.
                this.reportTrustStatus('re-pair-required');
                identities.endReset(false);
                throw error;
            }
            // Published while this body still owns the serialized reset section and before
            // admission is released, so a connection admitted by this reset already sees `ok`.
            this.reportTrustStatus('ok');
            identities.endReset(true);
            this.refreshPhones();
        };
        const next = this.resetChain.then(run, run);
        this.resetChain = next.then(
            () => undefined,
            () => undefined,
        );
        return next;
    }

    /**
     * Stops a pairing startup that is still awaiting its transport, without deleting anything.
     * It is deliberately not a cancellation: the abort path releases the handle and the core and
     * keeps the durable pending record (design D2/R8). An installed link is terminated by the
     * caller's `closeAll`.
     */
    abortPairingStartup(): void {
        this.pairingAbort += 1;
        // The startup is stale from here: no later await may install its link.
        this.nextPairingAttempt();
        this.pairingEnded = true;
    }

    private requireCoordinator(): RevocationCoordinator & RemovalOperations {
        const coordinator = this.coordinator;
        if (coordinator === null) throw new Error('trust store unavailable');
        return coordinator;
    }

    private reportTrustStatus(status: TrustStatus): void {
        this.trustState = status;
        if (this.disposed) return;
        // The mandated text of design D6: re-pair, never erase trust automatically.
        if (status === 're-pair-required') this.applyFailure(synthesizeAuthenticationFailed());
    }

    private pairingLinks(): readonly PairingLink[] {
        return this.pairingLink === null ? [] : [this.pairingLink];
    }

    /** User cancel of the current enrollment attempt; false when its cleanup failed. */
    async cancelPairing(): Promise<boolean> {
        // Cancel also invalidates a startup that has not installed its link yet.
        this.nextPairingAttempt();
        const link = this.pairingLink;
        this.pairingLink = null;
        this.pairingEnded = true;
        return link === null ? true : link.cancel();
    }

    private teardownPairing(): Promise<void> {
        const link = this.pairingLink;
        this.pairingLink = null;
        this.pairingEnded = true;
        return link === null ? Promise.resolve() : link.dispose();
    }

    private abandonPairing(): Promise<void> {
        // A port death also invalidates a startup still awaiting its transport.
        this.nextPairingAttempt();
        // Keep the link: a later real tab teardown must still delete the pending
        // record this dead link could not remove.
        const link = this.pairingLink;
        this.pairingEnded = true;
        return link === null ? Promise.resolve() : link.abandon();
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.nextPairingAttempt();
        this.session += 1;
        this.reconnect.dispose();
        this.cancelRemembered();
        this.cancelProof();
        this.connects.stop();
        this.bluetooth.stop();
        this.ageTimer = this.cancelTimer(this.ageTimer);
        this.copyTimer = this.cancelTimer(this.copyTimer);
        this.noticeTimer = this.cancelTimer(this.noticeTimer);
        this.storeFailure?.detach();
        void this.teardownPairing();
        this.pulls?.dispose();
        this.automaticCopy.dispose();
        this.history.dispose();
        for (const unsubscribe of this.unsubscribers) unsubscribe();
        this.unsubscribers.length = 0;
        this.view.dispose?.();
        if (this.controller.isOpen()) void this.controller.close('user');
    }

    private async restartHost(resetPolicy: boolean): Promise<void> {
        const token = ++this.session;
        if (resetPolicy) {
            this.reconnect.reset();
            this.brokenRecordCounts.clear();
        }
        this.failure = null;
        this.ready = null;
        this.phase = 'connecting_host';
        this.shuttingDown = false;
        this.render();

        if (this.controller.isOpen()) {
            this.ignoreUserClose += 1;
            await this.controller.close('user');
            if (token !== this.session || this.disposed) return;
        }

        const epoch = this.portGeneration;
        const ready = await this.ensureHostReady(epoch);
        if (token !== this.session || this.disposed) return;
        if (!ready) return;

        // A same-Mac Retry is a real access probe: keep the permission
        // guidance sticky, but perform a bounded scan so a granted permission
        // can clear it without requiring a host restart cycle.
        if (resetPolicy && this.macPermissionDenied && this.currentPlatform() === 'macos') {
            await this.runScan();
        }
    }

    private currentPlatform(): 'windows' | 'macos' | null {
        return this.ready?.platform ?? null;
    }

    private ensureHostReady(epoch: number): Promise<boolean> {
        if (this.ready !== null) return Promise.resolve(true);
        if (this.readiness?.epoch === epoch) return this.readiness.promise;

        const readiness: Readiness = { epoch, promise: this.negotiateHost(epoch) };
        this.readiness = readiness;
        const clear = (): void => {
            if (this.readiness === readiness) this.readiness = null;
        };
        void readiness.promise.then(clear, clear);
        return readiness.promise;
    }

    private async negotiateHost(epoch: number): Promise<boolean> {
        if (this.disposed || epoch !== this.portGeneration) return false;
        if (!this.controller.isOpen()) this.controller.open();
        const result = await this.controller.hello();
        if (this.disposed) return false;
        if (!result.ok) {
            // Missing-host and incompatible-API are the outcome of this exact
            // hello even though the host/protocol close already advanced the
            // port generation. Keep their actionable guidance; other stale
            // port-closure failures were already applied by handleClose.
            const terminalHelloFailure =
                (result.source === 'local' &&
                    (result.error.code === 'missing_host' ||
                        result.error.code === 'incompatible_api')) ||
                (result.source === 'wire' && result.error.code === 'incompatible_api');
            if (terminalHelloFailure) {
                this.applyFailure(result.error);
                return false;
            }
            if (epoch === this.portGeneration) this.applyFailure(result.error);
            return false;
        }
        if (epoch !== this.portGeneration) return false;
        this.acceptReady(result.event);
        return true;
    }

    private isAttemptLive(attempt: ReconnectAttempt, epoch: number, token: number): boolean {
        return (
            !this.disposed &&
            !this.shuttingDown &&
            epoch === this.portGeneration &&
            token === this.session &&
            this.reconnect.isCurrent(attempt)
        );
    }

    private async attemptRecovery(attempt: ReconnectAttempt): Promise<ReconnectOutcome> {
        if (this.disposed || this.shuttingDown || this.reconnect.suppressed) return false;
        const hostAttempt = attempt.key === 'host';
        // A link-recovery cycle belongs to the port that carried that link.
        // It must never open a replacement host on its own; the host cycle
        // owns replacement after an unexpected port loss. A cycle scheduled
        // before that port generation changed is invalid even if a timer fires
        // after the replacement is open.
        if (!hostAttempt && !this.ownsPort(attempt.key)) return false;

        const epoch = this.portGeneration;
        const token = this.session;
        if (!this.isAttemptLive(attempt, epoch, token)) return false;
        if (!(await this.ensureHostReady(epoch))) return false;
        if (!this.isAttemptLive(attempt, epoch, token)) return false;
        // The host cycle only reopens the host; phones connect on their own cycles.
        if (hostAttempt) return 'unproven';
        if (attempt.target.kind === 'hint') return this.recoverPhone(attempt.target);
        return this.recoverBySearch(attempt, epoch, token);
    }

    private ownsPort(key: string): boolean {
        const epoch = this.recoveryEpochs.get(key);
        return epoch === this.portGeneration && this.controller.isOpen();
    }

    /**
     * The saved address is only an opaque OS search candidate: the attempt
     * succeeds, and renews the phone's allowance, only after the authentication
     * gate opens. A failed one is a consumed attempt.
     */
    private async recoverPhone(
        target: Extract<ReconnectTarget, { kind: 'hint' }>,
    ): Promise<ReconnectOutcome> {
        const { peerId } = target;
        let oldLink = false;
        const outcome = await this.connectAt(
            peerId,
            { platformHint: target.hint },
            { handled: (result) => (oldLink = this.isOldLink(peerId, result)) },
        );
        if (oldLink) return 'renewed';
        if (outcome.kind === 'failed') this.phoneStates.attempted(peerId, outcome.scope);
        return outcome.kind === 'connected';
    }

    /**
     * An automatic attempt met a link that the system kept from an earlier host or page: the phone
     * rejected the new session on it and closed it. Once for each phone and port.
     */
    private isOldLink(peerId: string, outcome: ConnectOutcome): boolean {
        if (outcome.kind !== 'failed' || outcome.refused !== true) return false;
        // A Connect of the user ended the cycle: the rejection then answers the click.
        return this.reconnect.hasCycle(`peer:${peerId}`) && this.phoneStates.renewOnce(peerId);
    }

    /** A phone did not answer three times: its row says so and the search for it starts. */
    private async onExhausted(key: string): Promise<void> {
        if (!key.startsWith('peer:')) return;
        const peerId = key.slice('peer:'.length);
        if (this.removedPeers.has(peerId)) return;
        if (this.phoneStates.endCycle(peerId)) await this.doubtAddress(peerId);
        // A full limit is not solved by a search.
        if (this.phoneStates.failedAt(peerId, 'capacity')) return;
        this.offerSearch(peerId);
    }

    /** A scan that already runs shows that the radio works. */
    private async doubtAddress(peerId: string): Promise<void> {
        this.doubtedAddresses.add(peerId);
        const scanning = this.controller.snapshot().scans.some((scan) => scan.status === 'started');
        if (scanning) await this.dropDoubtedAddresses();
    }

    private async dropDoubtedAddresses(): Promise<void> {
        const doubted = [...this.doubtedAddresses];
        this.doubtedAddresses.clear();
        for (const peerId of doubted) {
            // The store reports its own failure.
            await this.repository?.forgetHint(peerId).catch(() => undefined);
        }
    }

    /** Starts the search for a phone, unless one is running or Bluetooth cannot be used. */
    private offerSearch(peerId: string): void {
        if (this.disposed || this.shuttingDown || !this.controller.isOpen()) return;
        // Its row reads "Searching…" already.
        if (this.removedPeers.has(peerId) || this.isSearchedFor(peerId)) return;
        if (isBluetoothFailure(this.failure)) this.doubtedAddresses.delete(peerId);
        if (this.isSearching() || isBluetoothFailure(this.failure)) {
            this.phoneStates.wait(peerId);
            this.render();
            this.trials.poke();
            // An open pairing panel starts no search, and only a scan tells that the radio is off.
            if (this.pairingFlow.busy) void this.lookForRadio();
            return;
        }
        void this.openSearch({ kind: 'phone', peerId }, false);
    }

    /** Shows a radio that is off; the watch then takes over. A scan that runs shows one that works. */
    private async lookForRadio(): Promise<void> {
        if (isBluetoothFailure(this.failure) || this.pairingFlow.view.step === 'running') return;
        if (this.scanCalls > 0 || this.scanHandles().length > 0) return;
        const token = this.session;
        const result = await this.startScan();
        if (token !== this.session || this.disposed) return;
        if (result.ok) await this.useCheckScan(result.event.scan_handle);
        else this.noteRadio(result.error);
    }

    private noteRadio(failure: FailureLike): void {
        if (!isRadioFailure(failure)) return;
        // The phones were not doubted for their addresses: the radio was off.
        this.doubtedAddresses.clear();
        this.applyFailure(failure);
    }

    /** True while no search may start by itself; an open pairing panel counts in every step. */
    private isSearching(): boolean {
        if (this.pairingFlow.open || this.isPairing()) return true;
        return this.searchTarget !== null || this.scanHandles().length > 0;
    }

    private isPairing(): boolean {
        return this.pairingFlow.busy || (this.pairingLink !== null && !this.pairingEnded);
    }

    /** The scans that run now; one without a handle yet counts as an empty string. */
    private scanHandles(): string[] {
        return this.controller
            .snapshot()
            .scans.filter((scan) => ['starting', 'started', 'stopping'].includes(scan.status))
            .map((scan) => scan.handle ?? '');
    }

    /** A running scan is reused when the target changes. */
    private async openSearch(target: SearchTarget, byUser: boolean): Promise<void> {
        if (target.kind !== 'phone' || !this.isSearchedFor(target.peerId)) this.trials.reset();
        // The user's search takes the place of a finished pairing panel.
        if (byUser && target.kind === 'phone' && !this.isPairing()) this.pairingFlow.close();
        await this.showSearch(target, byUser);
        this.trials.poke();
    }

    private async showSearch(target: SearchTarget, byUser: boolean): Promise<void> {
        this.searchTarget = target;
        this.searchByUser = byUser;
        this.searchStopped = false;
        this.forgetStoppedList();
        if (target.kind === 'phone') this.phoneStates.stopWaiting(target.peerId);
        this.render();
        const token = this.session;
        await this.scansFree();
        if (token !== this.session || this.disposed || this.searchTarget !== target) return;
        const running = this.startedScan();
        if (running !== undefined) {
            this.listScan = running.handle ?? null;
            this.render();
            await this.dropDoubtedAddresses();
            return;
        }
        const result = await this.startScan();
        if (token !== this.session || this.disposed) return;
        if (result.ok) {
            if (byUser) this.proveHost();
            await this.keepOrStopScan(result.event.scan_handle);
            return;
        }
        this.doubtedAddresses.clear();
        // A newer search, started while this one waited, keeps its target.
        if (this.searchTarget === target) this.searchTarget = null;
        this.applyFailure(result.error);
    }

    /** A scan whose search was closed during its start is stopped. */
    private async keepOrStopScan(handle: string | undefined): Promise<void> {
        if (this.searchTarget === null) {
            if (handle !== undefined) await this.stopScan(handle);
            return;
        }
        this.listScan = handle ?? null;
        this.markReady();
        await this.dropDoubtedAddresses();
    }

    private startedScan(): ConnectorSnapshot['scans'][number] | undefined {
        return this.controller.snapshot().scans.find((scan) => scan.status === 'started');
    }

    /** A list of a scan that no longer runs is not the list of the next search. */
    private forgetStoppedList(): void {
        const shown = this.controller
            .snapshot()
            .scans.find((scan) => scan.handle === this.listScan);
        if (shown?.status !== 'started') this.listScan = null;
    }

    /** The only callers of `controller.startScan` and `stopScan`: they remember the open call. */
    private async startScan(): Promise<ConnectorResult<ScanStateEvent>> {
        this.scanCalls += 1;
        try {
            return await this.controller.startScan();
        } finally {
            this.scanCalls -= 1;
            this.wakeScanWaiters();
        }
    }

    private async stopScan(handle: string): Promise<ConnectorResult<ScanStateEvent>> {
        this.scanCalls += 1;
        try {
            return await this.controller.stopScan(handle);
        } finally {
            this.scanCalls -= 1;
            this.wakeScanWaiters();
        }
    }

    private wakeScanWaiters(): void {
        const waiters = this.scanWaiters;
        this.scanWaiters = [];
        for (const wake of waiters) wake();
    }

    /**
     * No check, start or stop in flight and no scan on its way out. It also settles when the port
     * ends.
     */
    private async settleScans(): Promise<void> {
        const epoch = this.portGeneration;
        while (epoch === this.portGeneration && !this.disposed) {
            await this.bluetooth.idle();
            const scans = this.controller.snapshot().scans;
            if (this.scanCalls === 0 && !scans.some((scan) => scan.status === 'stopping')) return;
            await new Promise<void>((resolve) => this.scanWaiters.push(resolve));
        }
    }

    /**
     * [settleScans], and then no start of another caller is open either: what the caller starts in
     * the same step is the only one.
     */
    private async scansFree(): Promise<void> {
        do await this.settleScans();
        while (this.scanCalls > 0);
    }

    /** One look for a radio that came back (design D2). True ends the watch. */
    private async checkBluetooth(): Promise<boolean> {
        if (!this.controller.isOpen()) return true;
        if (this.scanCalls > 0 || this.scanHandles().length > 0) return false;
        const epoch = this.portGeneration;
        const token = this.session;
        const result = await this.startScan();
        const stale = epoch !== this.portGeneration || token !== this.session || this.disposed;
        if (stale) {
            if (result.ok && epoch === this.portGeneration) {
                await this.stopUnused(result.event.scan_handle);
            }
            return true;
        }
        if (!result.ok) return this.noteCheckFailure(result.error);
        await this.useCheckScan(result.event.scan_handle);
        if (epoch !== this.portGeneration || token !== this.session || this.disposed) return true;
        if (isBluetoothFailure(this.failure)) this.markReady();
        else if (this.bluetooth.stop()) void this.resumeAfterBluetooth();
        return true;
    }

    private noteCheckFailure(failure: FailureLike): boolean {
        if (isRadioFailure(failure) || !isBluetoothFailure(failure)) return false;
        this.applyFailure(failure);
        return true;
    }

    /** A search or a waiting pairing keeps the scan of a check; else it is stopped. */
    private async useCheckScan(handle: string | undefined): Promise<void> {
        if (this.searchTarget !== null && !this.searchStopped) {
            this.listScan = handle ?? null;
            return;
        }
        if (this.pairingFlow.view.step === 'choose' && !this.searchStopped) {
            this.searchTarget = { kind: 'pair' };
            this.searchByUser = true;
            this.listScan = handle ?? null;
            return;
        }
        await this.stopUnused(handle);
    }

    /** A refused stop is ignored: the scan ends at its limit. */
    private async stopUnused(handle: string | undefined): Promise<void> {
        if (handle !== undefined) await this.stopScan(handle);
    }

    /** The phones whose attempts ran out while the radio was off get a new round. */
    private async resumeAfterBluetooth(): Promise<void> {
        for (const key of this.reconnect.keys()) {
            if (!key.startsWith('peer:') || !this.reconnect.isExhausted(key)) continue;
            this.reconnect.discard(key);
            this.recoveryEpochs.delete(key);
        }
        this.resuming = true;
        try {
            await this.connectRemembered();
        } finally {
            this.resuming = false;
            this.offerWaiting();
        }
    }

    /** Clears the target and stops the scan it used. */
    private async closeSearch(): Promise<void> {
        if (this.searchTarget === null) return;
        this.searchTarget = null;
        this.render();
        // An expired scan is stopping by itself: a stop for it is refused as unknown.
        const started = this.controller
            .snapshot()
            .scans.filter((scan) => scan.status === 'started');
        for (const scan of started) {
            if (scan.handle !== undefined) await this.runStopScan(scan.handle);
        }
    }

    /** Closing the search that pairing uses closes the pairing with it. */
    private async closeUserSearch(): Promise<void> {
        this.trials.cancelChoice();
        if (this.pairingFlow.open) await this.closePairing();
        else await this.closeSearch();
    }

    /**
     * Removes a phone here whatever it answers (design D6): a connected phone is asked to remove
     * this computer first, and the page says so when it did not confirm.
     */
    private async removePhone(peerId: string): Promise<void> {
        if (this.coordinator === null || this.removedPeers.has(peerId)) return;
        const label = this.directory?.phones.find(
            (phone) => phone.installationId === peerId,
        )?.label;
        this.forsake(peerId);
        this.render();
        // A lost answer and a phone that cannot be asked end the same way.
        const result = await this.removePeer(peerId).catch(() => 'kept-no-response' as const);
        try {
            await this.revokePeer(peerId);
        } catch {
            // The repository reported the store failure, which fails the page closed.
            return;
        }
        this.settledRemovals.add(peerId);
        await this.directory?.refresh().catch(() => undefined);
        if (result === 'removed') this.render();
        else this.showNotice({ kind: 'removal_unconfirmed', label: label ?? '' });
    }

    private liftSettledRemovals(): void {
        for (const peerId of this.settledRemovals) this.removedPeers.delete(peerId);
        this.settledRemovals.clear();
    }

    /** Ends everything that could still connect to this phone or speak about it. */
    private forsake(peerId: string): void {
        this.removedPeers.add(peerId);
        this.removalCounts.set(peerId, (this.removalCounts.get(peerId) ?? 0) + 1);
        this.connects.end(peerId);
        this.takeOver(peerId);
        this.phoneStates.heldBack.add(peerId);
        this.phoneStates.succeeded(peerId);
        if (this.userFailure?.peerId === peerId) this.userFailure = null;
        if (this.isSearchedFor(peerId)) void this.closeSearch();
    }

    /** Offered only for a trust store that cannot be read; a healthy one is left alone. */
    private async resetPairing(): Promise<void> {
        if (this.trustState !== 're-pair-required') return;
        for (const phone of this.directory?.phones ?? []) this.forsake(phone.installationId);
        this.pairingFlow.close();
        void this.closeSearch();
        try {
            await this.resetTrust();
        } catch {
            this.showNotice({ kind: 'reset_failed' });
            return;
        }
        this.removedPeers.clear();
        this.phoneStates.heldBack.clear();
        await this.directory?.refresh().catch(() => undefined);
        this.leaveUnreadableState();
    }

    /** The unreadable store's report does not go with `resetTrust` alone. */
    private leaveUnreadableState(): void {
        if (this.failure?.code === 'authentication_failed' && this.ready !== null) {
            this.markReady();
            return;
        }
        this.render();
    }

    /** Connect on a phone's row: one attempt at its saved address, then a search. */
    private async runConnectPhone(peerId: string): Promise<void> {
        if (!this.canRunBleAction() || this.isPairing()) return;
        // The cycle that waits for the old links is the better attempt: it retries, and the first
        // connect of a new host can fail at once.
        if (this.oldLinks && this.reconnect.hasCycle(`peer:${peerId}`)) return;
        this.takeOver(peerId);
        if (this.handleOf(peerId) !== null) return;
        const token = this.session;
        const peers = await this.savedAddresses();
        if (token !== this.session || this.disposed) return;
        const hint = peers.find((peer) => peer.peerId === peerId)?.hint;
        if (hint === undefined && !this.connects.inFlight(peerId)) {
            await this.searchForPhone(peerId);
            return;
        }
        // A connect in flight is joined, so its target is not used.
        const outcome = await this.connectAt(peerId, { platformHint: hint ?? '' });
        if (outcome.kind !== 'failed') return;
        if (outcome.scope !== 'address' && outcome.scope !== 'phone') return;
        this.userFailure = { peerId, failure: outcome.failure, chosen: false };
        if (outcome.scope === 'address') await this.doubtAddress(peerId);
        await this.searchForPhone(peerId);
    }

    /** The search that the user's Connect leads to. A pairing that began meanwhile keeps its own. */
    private async searchForPhone(peerId: string): Promise<void> {
        if (!this.isPairing()) {
            await this.openSearch({ kind: 'phone', peerId }, true);
            return;
        }
        this.phoneStates.wait(peerId);
        this.render();
    }

    /** A choice of the user for this phone ends its cycle and lifts an earlier hold-back. */
    private takeOver(peerId: string): void {
        this.brokenRecordCounts.delete(peerId);
        this.doubtedAddresses.delete(peerId);
        this.phoneStates.heldBack.delete(peerId);
        this.phoneStates.stopWaiting(peerId);
        this.phoneStates.endCycle(peerId);
        // Not `discard`: the choice also lifts the suppression that a Disconnect recorded.
        this.reconnect.noteSuccess(`peer:${peerId}`);
        this.recoveryEpochs.delete(`peer:${peerId}`);
    }

    /** A device chosen in a search is the target phone; without a target it is as before. */
    private async runChoice(deviceHandle: string, peerId?: string): Promise<void> {
        if (peerId === undefined && this.pairingFlow.busy) {
            this.choosePairingDevice(deviceHandle);
            return;
        }
        const target = this.searchTarget;
        if (peerId !== undefined || target?.kind !== 'phone') {
            await this.runConnect(deviceHandle, peerId);
            return;
        }
        if (!this.canRunBleAction()) return;
        await this.trials.choose(
            deviceHandle,
            target.peerId,
            () => this.stillChosen(target.peerId, deviceHandle),
            () => this.connectChosen(target.peerId, deviceHandle),
        );
        this.offerWaiting();
    }

    /** A choice that waited for a try is dropped when its search or its phone moved on. */
    private stillChosen(peerId: string, deviceHandle: string): boolean {
        if (this.searchTarget !== null && !this.isSearchedFor(peerId)) return false;
        if (this.pairingFlow.open || this.removedPeers.has(peerId)) return false;
        return this.handleOf(peerId) === null && !this.isLinked(deviceHandle);
    }

    /** True while a link that belongs to a phone uses this device. */
    private isLinked(deviceHandle: string): boolean {
        const snapshot = this.controller.snapshot();
        const device = snapshot.devices.find((each) => each.handle === deviceHandle);
        if (device === undefined) return false;
        const links = snapshot.connections.filter(
            (link) => link.handle !== null && this.connectionPeerTargets.has(link.handle),
        );
        return usedBy(device, links);
    }

    private async connectChosen(peerId: string, deviceHandle: string): Promise<ConnectOutcome> {
        this.takeOver(peerId);
        const outcome = await this.connectAt(peerId, { deviceHandle });
        if (isPhoneOrAddressFailure(outcome)) {
            this.userFailure = { peerId, failure: outcome.failure, chosen: true };
            this.render();
        }
        return outcome;
    }

    private async recoverBySearch(
        attempt: ReconnectAttempt,
        epoch: number,
        token: number,
    ): Promise<boolean> {
        await this.scansFree();
        if (!this.isAttemptLive(attempt, epoch, token)) return false;
        if (this.startedScan() === undefined) {
            const result = await this.startScan();
            if (!this.isAttemptLive(attempt, epoch, token)) return false;
            if (!result.ok) {
                this.applyFailure(result.error);
                return false;
            }
            this.recoveryEpochs.delete(attempt.key);
        }
        this.markReady();
        return true;
    }

    /**
     * One connect in flight for each phone, for automatic and user connects alike. With
     * `afterMs` the first attempt waits that long; every attempt waits for a link that this side
     * closed to go down.
     */
    private async connectAt(
        peerId: string,
        target: ConnectTarget,
        options: {
            afterMs?: number;
            trial?: boolean;
            /** True when the caller dealt with the outcome, so that nothing is noted. */
            handled?: (outcome: ConnectOutcome) => boolean;
        } = {},
    ): Promise<ConnectOutcome> {
        const joined = this.connects.inFlight(peerId);
        // Only the first attempt waits for `afterMs`: an occupied link has its own retries.
        let delay = options.afterMs ?? 0;
        const attempt = (): ReturnType<ConnectAttempt> => {
            const ms = delay;
            delay = 0;
            return ms === 0 && this.releases.isFree(this.addressOf(target))
                ? this.attemptConnect(peerId, target)
                : this.attemptAfter(ms, peerId, target);
        };
        if (!joined) this.connectingTo.set(peerId, this.addressOf(target) ?? '');
        const result = this.connects.run(peerId, attempt);
        this.render();
        const outcome = await result;
        if (!joined) this.noteRun(peerId, outcome, options);
        return outcome;
    }

    /** A try that did not reach the phone says nothing about the phone or its saved address. */
    private noteRun(
        peerId: string,
        outcome: ConnectOutcome,
        options: { trial?: boolean; handled?: (outcome: ConnectOutcome) => boolean },
    ): void {
        this.connectingTo.delete(peerId);
        if (options.trial === true && isPhoneOrAddressFailure(outcome)) return;
        if (options.handled?.(outcome) === true) return;
        this.noteOutcome(peerId, outcome);
    }

    /** The address a connect goes to; a device handle stands for its device's hint. */
    private addressOf(target: ConnectTarget): string | undefined {
        if ('platformHint' in target) return target.platformHint;
        const devices = this.controller.snapshot().devices;
        return devices.find((device) => device.handle === target.deviceHandle)?.platformHint;
    }

    /** Nothing is connected when the port or the page went during the wait. */
    private async attemptAfter(
        ms: number,
        peerId: string,
        target: ConnectTarget,
    ): ReturnType<ConnectAttempt> {
        const epoch = this.portGeneration;
        const token = this.session;
        const gone = (): boolean =>
            this.disposed || epoch !== this.portGeneration || token !== this.session;
        if (ms > 0) {
            await new Promise<void>((resolve) => this.clockTimers.setTimeout?.(resolve, ms));
        }
        if (!gone()) await this.releases.free(this.addressOf(target));
        return gone() ? { kind: 'stale' } : this.attemptConnect(peerId, target);
    }

    private async attemptConnect(
        peerId: string,
        target: ConnectTarget,
    ): ReturnType<ConnectAttempt> {
        const epoch = this.portGeneration;
        const token = this.session;
        const removals = this.removalCounts.get(peerId);
        const stale = (): boolean =>
            this.disposed ||
            epoch !== this.portGeneration ||
            token !== this.session ||
            removals !== this.removalCounts.get(peerId) ||
            this.removedPeers.has(peerId);
        await this.loadInstallationIdentity();
        // Cancellation or port replacement during the identity read must be
        // observed before any transport connect is issued.
        if (stale()) return { kind: 'stale' };
        const result = await this.controller.connect(target);
        if (stale()) {
            if (result.ok) await this.closeUnowned(result.event.connection_handle);
            return { kind: 'stale' };
        }
        if (!result.ok) {
            return connectFailed(linkFailure(result.error, this.ready?.platform), target);
        }
        const handle = result.event.connection_handle;
        this.openingHandles.add(handle);
        try {
            const hint = 'platformHint' in target ? target.platformHint : undefined;
            const opened = await this.authenticateConnection(result.event, peerId, token, hint);
            if (stale()) return { kind: 'stale' };
            if (opened === 'authenticated') return { kind: 'connected' };
            return handshakeFailed(opened);
        } finally {
            this.openingHandles.delete(handle);
        }
    }

    /** A link that no longer belongs to this attempt must not outlive it unowned. */
    private async closeUnowned(handle: string): Promise<void> {
        await this.controller.disconnect(handle).catch(() => undefined);
    }

    private noteOutcome(peerId: string, outcome: ConnectOutcome): void {
        if (outcome.kind === 'stale') return;
        if (outcome.kind === 'connected') {
            this.notePhoneConnected(peerId);
            return;
        }
        const { scope } = outcome;
        if (scope === 'address' || scope === 'phone' || scope === 'capacity') {
            this.phoneStates.fail(peerId, scope, outcome.failure);
            this.refreshPhones();
            this.render();
            return;
        }
        this.applyFailure(outcome.failure);
    }

    private notePhoneConnected(peerId: string): void {
        this.phoneStates.succeeded(peerId);
        this.phoneStates.stopWaiting(peerId);
        // Whoever started the connect, the phone's cycle is over.
        this.reconnect.noteSuccess(`peer:${peerId}`);
        this.doubtedAddresses.delete(peerId);
        this.recoveryEpochs.delete(`peer:${peerId}`);
        this.proveHost();
        this.refreshPhones();
        if (this.userFailure?.peerId === peerId) this.userFailure = null;
        // An earlier Bluetooth failure leaves the page.
        this.markReady();
        void this.closeSearchFor(peerId).then(() => this.offerWaiting());
    }

    private async closeSearchFor(peerId: string): Promise<void> {
        if (this.isSearchedFor(peerId)) await this.closeSearch();
    }

    /** A try that fails after its search was closed leaves room for a waiting phone. */
    private async tryDevice(peerId: string, deviceHandle: string): Promise<ConnectOutcome> {
        const outcome = await this.connectAt(peerId, { deviceHandle }, { trial: true });
        // A full limit is not solved by a search: a refusal offers none. The phone keeps waiting.
        if (outcome.kind === 'failed' && outcome.scope === 'capacity') return outcome;
        if (outcome.kind === 'failed' && this.searchTarget === null) this.offerWaiting();
        return outcome;
    }

    /** Starts the search for the first waiting phone, when nothing else is going on. */
    private offerWaiting(): void {
        if (this.isHeldUp()) return;
        this.waitsForScans = this.controller.snapshot().scans.length > 0;
        if (this.waitsForScans) return;
        const peerId = [...this.phoneStates.waiting].find((each) => this.mayStartWaiting(each));
        if (peerId !== undefined) void this.openSearch({ kind: 'phone', peerId }, false);
    }

    /** What keeps a waiting phone waiting; the end of each leads to it again. */
    private isHeldUp(): boolean {
        if (this.disposed || this.shuttingDown || !this.controller.isOpen()) return true;
        if (this.searchTarget !== null || this.pairingFlow.open || this.isPairing()) return true;
        return isBluetoothFailure(this.failure) || this.resuming || this.trials.choosing;
    }

    private mayStartWaiting(peerId: string): boolean {
        const cycle = this.reconnect.statusFor(`peer:${peerId}`);
        if (cycle.scheduled || cycle.inFlight || this.removedPeers.has(peerId)) return false;
        return this.isFreeToConnect(peerId);
    }

    /** A scan that ended by itself ends the search for a phone that it belongs to. */
    private noteScanEnd(snapshot: ConnectorSnapshot): void {
        const before = this.lastScans.get(this.listScan ?? '');
        this.lastScans = new Map(snapshot.scans.map((scan) => [scan.handle ?? '', scan]));
        if (before !== undefined && !this.lastScans.has(this.listScan ?? '')) {
            // A stop of the page ends a scan too, but not one that ran out.
            if (before.status !== 'stopping' || before.locallyExpired) {
                // The host has the same limit, and its stop can arrive before the page's timer.
                const atLimit = this.now() >= before.expiresAt - SCAN_END_SLACK_MS;
                this.endSearch(before.locallyExpired || atLimit);
            }
        }
        if (this.waitsForScans && snapshot.scans.length === 0) this.offerWaiting();
    }

    /** No result: the row offers Connect, and no search starts by itself. */
    private endSearch(ranOut: boolean): void {
        const target = this.searchTarget;
        // A pairing search that reached its limit stays over: the radio check may not take it up.
        if (ranOut && target?.kind === 'pair') this.searchStopped = true;
        if (target?.kind !== 'phone') return;
        this.searchTarget = null;
        this.phoneStates.stopWaiting(target.peerId);
        this.phoneStates.chooseConnect.add(target.peerId);
    }

    private async scheduleAutomaticRecovery(key: string, scope: RecoveryScope): Promise<void> {
        if (this.disposed || this.shuttingDown || this.reconnect.suppressed) return;
        const epoch = this.portGeneration;
        const token = this.session;
        const target = await this.recoveryTarget(scope);
        if (
            this.disposed ||
            this.shuttingDown ||
            epoch !== this.portGeneration ||
            token !== this.session ||
            this.reconnect.suppressed
        ) {
            return;
        }
        if (target === null) {
            // A broken sequence that names no saved address is left alone: nothing is searched.
            if (scope.kind === 'associated' && !scope.onlyActive)
                this.offerSearch(scope.peer.peerId);
            return;
        }
        // Only a broken sequence is recovered after this side closed the link itself.
        const delayed = scope.kind === 'associated' && scope.onlyActive;
        const options = delayed ? { firstDelayMs: RELEASE_DELAY_MS } : {};
        if (this.reconnect.schedule(key, target, options)) {
            if (scope.kind === 'associated') this.phoneStates.endCycle(scope.peer.peerId);
            this.recoveryEpochs.set(key, epoch);
        }
        this.render();
    }

    /** Null when the loss gets no cycle. */
    private async recoveryTarget(scope: RecoveryScope): Promise<ReconnectTarget | null> {
        // A link with no defensible peer association must not select an
        // unrelated phone's address: it recovers by a search.
        if (scope.kind !== 'associated') return { kind: 'search', reason: 'none' };
        const peers = await this.savedAddresses();
        const match = peers.find((peer) => peer.peerId === scope.peer.peerId);
        if (match === undefined || this.phoneStates.heldBack.has(match.peerId)) return null;
        return { kind: 'hint', peerId: match.peerId, hint: match.hint };
    }

    private markReady(): void {
        this.failure = null;
        this.phase = 'ready';
        this.macPermissionDenied = false;
        this.render();
        if (this.bluetooth.stop()) void this.resumeAfterBluetooth();
    }

    private canRunBleAction(): boolean {
        if (this.disposed || !this.controller.isOpen()) return false;
        if (this.phase === 'ready') return true;
        return this.phase === 'failed' && this.failure?.recoverability === 'retryable';
    }

    private async runScan(): Promise<void> {
        if (!this.canRunBleAction()) return;
        const token = this.session;
        const target = this.searchTarget;
        await this.scansFree();
        if (token !== this.session || this.disposed) return;
        // The search that this call began with was closed meanwhile.
        const closed = (): boolean => target !== null && this.searchTarget === null;
        if (closed()) return;
        const running = this.startedScan();
        if (running !== undefined) this.listScan = running.handle ?? null;
        else {
            const result = await this.startScan();
            if (token !== this.session || this.disposed) return;
            if (!result.ok) {
                this.applyFailure(result.error);
                this.render();
                return;
            }
            if (closed()) return this.stopUnused(result.event.scan_handle);
            this.listScan = result.event.scan_handle;
        }
        this.proveHost();
        this.markReady();
    }

    private async runStopScan(handle: string): Promise<void> {
        if (!this.canRunBleAction()) return;
        const token = this.session;
        const result = await this.stopScan(handle);
        if (token !== this.session || this.disposed) return;
        if (result.ok) {
            this.markReady();
            return;
        }
        this.applyFailure(result.error);
        this.render();
    }

    private async runConnect(deviceHandle: string, peerId?: string): Promise<void> {
        if (!this.canRunBleAction()) return;
        const token = this.session;
        await this.loadInstallationIdentity();
        if (token !== this.session || this.disposed) return;
        const intended = await this.intendedPeer(peerId);
        if (token !== this.session || this.disposed) return;
        if (intended === undefined) {
            // Zero or several active-family phones and no explicit id: fail
            // closed before any transport connect.
            this.applyFailure(synthesizeAuthenticationFailed());
            return;
        }
        this.takeOver(intended);
        await this.connectAt(intended, { deviceHandle });
    }

    private async intendedPeer(explicit?: string): Promise<string | undefined> {
        if (explicit !== undefined && explicit.length > 0) return explicit;
        const repository = this.repository;
        if (repository === null) return undefined;
        try {
            return SessionManager.intendedPeer(await repository.peers());
        } catch {
            // A denied/unavailable trust read never selects a peer.
            return undefined;
        }
    }

    /**
     * Runs the authenticated session for one transport connect. Only an open
     * gate fixes the connection's peer target; a transport success or a failed
     * authentication leaves it unset, and the caller reports the generic failure.
     */
    private async authenticateConnection(
        event: ConnectedEvent,
        peerId: string,
        token: number,
        fallbackHint?: string,
    ): Promise<SessionOpenResult['result']> {
        const handle = event.connection_handle;
        const sessions = this.sessions;
        // A new open is gated on every reset in flight and on an identity refresh: a reset must
        // never let a session sign with the installation id it deleted, and a failed reset must
        // never be bypassed with the identity the store still holds (finding A).
        if (this.identities !== null) {
            const admitted = await this.identities.settled();
            if (token !== this.session || this.disposed) return 'failed';
            if (!admitted) {
                // No session owns this transport, so nothing else can ever close it: a session
                // deadline and a later `closeAll()` only see the session registry. Close the
                // refused handle here, and mark it so its disappearance never schedules an
                // authentication-failure recovery for a peer this connector may not serve.
                this.sessionFailedHandles.add(handle);
                await this.controller.disconnect(handle).catch(() => undefined);
                if (token !== this.session || this.disposed) return 'failed';
                // The caller reports the refusal as the generic authentication failure; the
                // reset's own failure already reported the single "re-pair required" status.
                return 'failed';
            }
        }
        const opened =
            sessions === null ? { result: 'failed' as const } : await sessions.open(handle, peerId);
        if (token !== this.session || this.disposed) return 'failed';
        if (opened.result !== 'authenticated') {
            this.sessionFailedHandles.add(handle);
            return opened.result;
        }
        this.connectionPeerTargets.set(handle, {
            peerId: opened.peerId,
            hint: event.platform_hint ?? fallbackHint ?? '',
        });
        this.sessionFailedHandles.delete(handle);
        return opened.result;
    }

    private async runDisconnect(connectionHandle: string): Promise<void> {
        if (this.disposed) return;
        const token = this.session;
        const peer = this.connectionPeerTargets.get(connectionHandle);
        if (peer !== undefined) this.phoneStates.heldBack.add(peer.peerId);
        this.userDisconnectHandles.add(connectionHandle);
        if (this.pullSessions().has(connectionHandle)) this.leavingFull.add(connectionHandle);
        this.reconnect.cancel(
            peer === undefined ? `connection:${connectionHandle}` : `peer:${peer.peerId}`,
            'user_disconnect',
        );
        this.recoveryEpochs.delete(
            peer === undefined ? `connection:${connectionHandle}` : `peer:${peer.peerId}`,
        );
        if (peer !== undefined) {
            this.reconnect.cancel(`connection:${connectionHandle}`, 'user_disconnect');
            this.recoveryEpochs.delete(`connection:${connectionHandle}`);
        }

        const result = await this.controller.disconnect(connectionHandle);
        this.leavingFull.delete(connectionHandle);
        if (token !== this.session || this.disposed) return;
        if (result.ok) this.connectionPeerTargets.delete(connectionHandle);
        else this.disconnectFailed(connectionHandle, peer?.peerId, result.error);
        this.render();
    }

    /** A link that is gone is what the user wanted; a closed port has shown its own failure. */
    private disconnectFailed(
        handle: string,
        peerId: string | undefined,
        failure: FailureLike,
    ): void {
        if (!this.controller.snapshot().connections.some((c) => c.handle === handle)) {
            this.userDisconnectHandles.delete(handle);
            this.connectionPeerTargets.delete(handle);
            return;
        }
        if (peerId === undefined) this.applyFailure(failure);
        else this.phoneStates.fail(peerId, 'link', failure);
    }

    private async runShutdown(): Promise<void> {
        if (this.disposed || this.shuttingDown) return;
        const token = ++this.session;
        this.shuttingDown = true;
        this.reconnect.suppress('shutdown');
        this.bluetooth.stop();
        this.render();

        const result = await this.controller.shutdown();
        if (token !== this.session || this.disposed) return;
        if (!result.ok) {
            // No close may follow: the port can be lost already. Reconnect must stay usable.
            this.shuttingDown = false;
            this.applyFailure(result.error);
            return;
        }
        this.phase = 'shut_down';
        this.ready = null;
        this.failure = null;
        this.render();
    }

    private acceptReady(event: ReadyEvent): void {
        this.ready = readySummary(event);
        this.portWasReady = true;
        this.failure = null;
        this.phase = 'ready';
        this.shuttingDown = false;
        if (event.platform !== 'macos') this.macPermissionDenied = false;
        this.armRemembered();
        this.armProof();
        this.render();
    }

    private applyFailure(failure: FailureLike, phase: ConnectorPhase = 'failed'): void {
        this.failure = failure;
        this.phase = phase;
        if (isRadioFailure(failure)) this.bluetooth.start();
        if (failure.code === 'missing_host') this.reconnect.suppress('missing_host');
        if (failure.code === 'incompatible_api') this.reconnect.suppress('incompatible_api');
        if (
            this.ready?.platform === 'macos' &&
            (failure.stage === 'access_denied' || failure.stage === 'permission_pending')
        ) {
            this.macPermissionDenied = true;
        }
        this.render();
    }

    private handleFailure(failure: ConnectorFailure): void {
        if (this.disposed || this.shuttingDown) return;
        this.applyFailure(failure);
    }

    private handleWireError(failure: Extract<WireEvent, { type: 'error' }>): void {
        if (this.disposed || this.shuttingDown) return;
        // Unsolicited host failures are real, actionable bridge outcomes. They
        // are never correlated to a request here and never close a healthy
        // port or its other connections.
        this.applyFailure(failure);
    }

    private handleClose(close: ConnectorClose): void {
        if (this.disposed) return;
        this.devices = [];
        // A native-host port death is not connector-context loss: OTP2-STA-010d
        // deletes a genuinely-pending client record only when the document/tab
        // ends. Close the core handle and keep the durable pending record so a
        // later recovery session can resume; the real tab teardown still deletes it.
        void this.abandonPairing();
        this.endPairingWithPort();
        // No event outlives a port that answered `hello`. A host that never did delivered
        // none, so its end keeps the stored codes.
        if (this.portWasReady) this.history.clear();
        this.portWasReady = false;
        // Every port death/replacement invalidates pending readiness and
        // recovery reads from the previous generation, including an ignored
        // user close used to restart the host.
        this.portGeneration += 1;
        this.readiness = null;
        this.cancelRemembered();
        this.cancelProof();
        this.connects.stop();
        this.bluetooth.stop();
        this.wakeScanWaiters();
        this.openingHandles.clear();
        this.searchTarget = null;
        this.listScan = null;
        this.userFailure = null;
        this.phoneStates.forgetPort();
        this.doubtedAddresses.clear();
        this.connectionPeerTargets.clear();
        this.connectingTo.clear();
        this.lastScans = new Map();
        this.waitsForScans = false;
        this.trials.cancelChoice();
        this.trials.reset();
        this.sessionFailedHandles.clear();
        this.removalHoldHandles.clear();
        this.brokenRecordHandles.clear();
        this.pairingHandles.clear();
        for (const key of this.reconnect.keys()) {
            if (key === 'host') continue;
            this.reconnect.discard(key);
            this.recoveryEpochs.delete(key);
        }
        if (close.reason === 'user' && this.ignoreUserClose > 0) {
            this.ignoreUserClose -= 1;
            return;
        }
        if (close.reason === 'user') {
            this.reconnect.suppress('intentional_close');
            this.shuttingDown = false;
            this.phase = 'disconnected';
            this.ready = null;
            this.failure = null;
            this.trackedConnections = new Map();
            this.render();
            return;
        }
        if (this.endsShutdown(close)) {
            this.reconnect.suppress('shutdown');
            this.shuttingDown = false;
            this.phase = 'shut_down';
            this.ready = null;
            this.failure = null;
            this.trackedConnections = new Map();
            this.render();
            return;
        }
        if (close.reason === 'missing_host') {
            this.ready = null;
            this.trackedConnections = new Map();
            this.applyFailure(synthesizeMissingHost());
            return;
        }
        if (close.reason === 'protocol') {
            this.reconnect.suppress('intentional_close');
            this.ready = null;
            this.trackedConnections = new Map();
            if (this.failure === null) {
                this.applyFailure(synthesizeProtocolViolation('protocol_close'));
            } else {
                this.phase = 'failed';
                this.render();
            }
            return;
        }

        // Unexpected port loss. This is the only automatic host-recovery path.
        this.ready = null;
        this.trackedConnections = new Map();
        this.applyFailure(synthesizePortClosed('hello'), 'disconnected');
        if (!this.shuttingDown) void this.scheduleAutomaticRecovery('host', { kind: 'host' });
    }

    /**
     * The host exits right after `shutdown_complete`, and Chrome can report that before this
     * page closes the port: the lost port is then the end of the shutdown the user asked for.
     */
    private endsShutdown(close: ConnectorClose): boolean {
        return close.reason === 'shutdown' || (this.shuttingDown && close.reason === 'port_lost');
    }

    /** A link that left the snapshot gets a recovery cycle, unless its loss was expected. */
    private recoverLost(handle: string, status: TrackedConnection['status']): void {
        if (this.removalHoldHandles.delete(handle)) return;
        if (this.pairingHandles.delete(handle)) {
            this.notePairingLost(handle);
            return;
        }
        if (this.userDisconnectHandles.delete(handle)) return;
        // The connect that opened this link reports its outcome itself.
        if (this.openingHandles.has(handle)) return;

        const peer = this.connectionPeerTargets.get(handle);
        if (peer !== undefined && this.phoneStates.heldBack.has(peer.peerId)) return;
        if (this.sessionFailedHandles.delete(handle)) return;
        const key = peer === undefined ? `connection:${handle}` : `peer:${peer.peerId}`;
        if (this.reconnect.isSuppressed(key)) return;
        // A broken sequence is closed from this side, so its link leaves while `disconnecting`.
        const broken = this.brokenRecordHandles.delete(handle);
        if (!broken && status !== 'connected' && status !== 'ambiguous') return;
        void this.scheduleAutomaticRecovery(
            key,
            peer === undefined
                ? { kind: 'link' }
                : { kind: 'associated', peer, onlyActive: broken },
        );
    }

    /** Drops the marks of the links that left the snapshot. */
    private forgetGone(next: ReadonlyMap<string, unknown>): void {
        for (const marks of [
            this.userDisconnectHandles,
            this.sessionFailedHandles,
            this.removalHoldHandles,
            this.brokenRecordHandles,
        ]) {
            for (const handle of [...marks]) {
                if (!next.has(handle)) marks.delete(handle);
            }
        }
    }

    /** Tells which links this side is closing, before their phones are forgotten. */
    private noteReleases(snapshot: ConnectorSnapshot): void {
        const closing = snapshot.connections
            .filter((connection) => connection.status === 'disconnecting')
            .map(
                (connection) =>
                    connection.platformHint ??
                    this.connectionPeerTargets.get(connection.handle)?.hint ??
                    '',
            );
        this.releases.update(new Set(closing));
    }

    private handleChange(snapshot: ConnectorSnapshot): void {
        if (this.disposed) return;
        this.noteReleases(snapshot);
        this.wakeScanWaiters();
        this.devices = snapshot.devices.map((device) => ({
            handle: device.handle,
            label: device.label,
        }));
        const next = new Map(
            snapshot.connections.map((connection) => [
                connection.handle,
                {
                    status: connection.status,
                    ...(connection.deviceHandle === undefined
                        ? {}
                        : { deviceHandle: connection.deviceHandle }),
                    ...(connection.platformHint === undefined
                        ? {}
                        : { platformHint: connection.platformHint }),
                } satisfies TrackedConnection,
            ]),
        );

        // Recovery is keyed to negotiated transport readiness, not the
        // presentation phase: an unrelated retryable scan/connect failure may
        // show an error banner while the host and other links stay valid.
        if (this.ready !== null && this.controller.isOpen() && !this.shuttingDown) {
            for (const [handle, previous] of this.trackedConnections) {
                if (!next.has(handle)) this.recoverLost(handle, previous.status);
            }
        }
        // A mark recorded after its handle already left the snapshot must not linger until
        // some later port close.
        this.forgetGone(next);
        for (const [handle, peer] of [...this.connectionPeerTargets]) {
            if (next.has(handle)) continue;
            this.phoneStates.linkEnded(peer.peerId);
            this.connectionPeerTargets.delete(handle);
        }
        this.trackedConnections = next;
        this.noteScanEnd(snapshot);
        this.render();
        this.trials.poke();
    }

    private pullSessions(): ReadonlyMap<string, PullSessionView> {
        const sessions = new Map<string, PullSessionView>();
        for (const session of this.sessions?.authenticatedSessions() ?? []) {
            if (session.sessionClass !== SessionClass.FULL) continue;
            const pull = this.pulls?.state(session.handle);
            sessions.set(session.handle, {
                ...(pull === undefined ? {} : { pull }),
                removalPending: this.sessions?.removalPending(session.handle) === true,
            });
        }
        return sessions;
    }

    private render(): void {
        if (this.disposed) return;
        this.view.render(
            buildViewModel(this.controller.snapshot(), {
                phase: this.phase,
                ready: this.ready,
                failure: this.failure,
                macPermissionDenied: this.macPermissionDenied,
                shuttingDown: this.shuttingDown,
                reconnect: {
                    // The page-wide line is about the bridge; a phone's cycle is on its row.
                    ...this.reconnect.statusFor('host'),
                    maxAttempts: this.reconnect.maxAttempts,
                    suppressed: this.reconnect.suppressed,
                },
                pullSessions: this.pullSessions(),
                searchTarget: this.searchTarget,
                searchByUser: this.searchByUser,
                listScan: this.listScan,
                trials: this.searchedTrials(),
                userFailure: this.userFailure,
                codes: this.history.live(),
                copy: this.copyState,
                automaticCopy: {
                    state: this.automaticCopy.state,
                    result: this.automaticCopy.result,
                },
                notice: this.notice,
                trustStatus: this.trustState,
                pairing: this.pairingFlow.view,
                phones: this.phoneFacts(),
                codesLoaded: this.codesLoaded,
                system: this.system,
            }),
        );
    }
}

// ---------------------------------------------------------------------------
// Production DOM view
// ---------------------------------------------------------------------------

type FailedOutcome = Extract<ConnectOutcome, { kind: 'failed' }>;

function isPhoneOrAddressFailure(outcome: ConnectOutcome): outcome is FailedOutcome {
    return outcome.kind === 'failed' && (outcome.scope === 'address' || outcome.scope === 'phone');
}

/** A handshake that failed: the page shows the same failure whether the phone rejected it or not. */
function handshakeFailed(result: 'refused' | 'failed'): ConnectOutcome {
    const failure = synthesizeAuthenticationFailed();
    if (result === 'refused') return { kind: 'failed', scope: 'phone', failure, refused: true };
    return { kind: 'failed', scope: 'phone', failure };
}

function connectFailed(
    failure: FailureLike,
    target: ConnectTarget,
): Awaited<ReturnType<ConnectAttempt>> {
    const kind = 'platformHint' in target ? 'address' : 'device';
    const scope = connectFailureScope(failure, kind);
    return scope === 'occupied'
        ? { kind: 'occupied', failure }
        : { kind: 'failed', scope, failure };
}

function createMirror(deps: ConnectorAppDeps, history: OtpHistory): HistoryMirror | null {
    if (deps.codes === undefined) return null;
    return new HistoryMirror({
        ...deps.codes,
        history,
        wall: deps.wall ?? (() => Date.now()),
    });
}

/** The page's ports to `chrome.storage.session`; the worker is told of each write. */
function sessionHistoryPorts(token: string): HistoryPorts {
    return {
        area: chrome.storage.session,
        lock: (operation) => navigator.locks.request(HISTORY_KEY, operation),
        notify: () => {
            void chrome.runtime
                .sendMessage({ type: 'veles.history.changed', token })
                .catch(() => undefined);
        },
    };
}

/** The page reads and writes the setting; the worker reads it again before it lets a copy run. */
function automaticCopyPorts(token: string): AutomaticCopyPorts {
    return {
        load: () => readAutomaticCopy(chrome.storage.local),
        save: (on) => writeAutomaticCopy(chrome.storage.local, on),
        copy: async (code, { copyId, expiresAt }) => {
            const result: unknown = await chrome.runtime.sendMessage({
                type: 'veles.clipboard.auto-copy',
                token,
                code,
                copyId,
                expiresAt,
                // A wall clock set back before the request arrives does not add to this.
                remainingMillis: expiresAt - Date.now(),
            });
            return (result as { ok?: unknown } | null | undefined)?.ok === true;
        },
        cancel: (copyId) => {
            void chrome.runtime
                .sendMessage({ type: 'veles.clipboard.cancel', token, copyId })
                .catch(() => undefined);
        },
    };
}

/**
 * Drops expired events when the page becomes visible: its timers may not have run while it was
 * hidden or the computer slept. Returns the removal of the listener.
 */
export function purgeOnVisible(
    document: Document,
    app: Pick<ConnectorApp, 'purgeHistory'>,
): () => void {
    const listener = (): void => {
        if (!document.hidden) app.purgeHistory();
    };
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
}

export { DocumentConnectorView };

// ---------------------------------------------------------------------------
// Production bootstrap
// ---------------------------------------------------------------------------

let productionApp: ConnectorApp | null = null;
let bootstrapInFlight: Promise<ConnectorApp | null> | null = null;

function createChromeConnectorOwnership(): ConnectorOwnership {
    return new ConnectorOwnership({
        runtime: {
            sendMessage: (message) => chrome.runtime.sendMessage(message),
            onMessage: chrome.runtime
                .onMessage as unknown as ConnectorOwnershipApi['runtime']['onMessage'],
        },
        currentTab: () => chrome.tabs.getCurrent(),
    });
}

/**
 * The connector's single trust repository, identity and session engine wiring.
 * The repository's verifier is supplied by the app and forwards to the session
 * manager's stage-bound verifier; lookup and mirror upgrade use the same store,
 * so there is no second, permissive verifier anywhere.
 */
function productionSessionOptions(): ConnectorSessionOptions {
    const keys = new IndexedDbIdentityStore();
    return {
        createRepository(
            verifier: AuthenticationVerifier,
            _proofs: ProofRegistry,
            onStoreFailure?: () => void,
        ): ChromeTrustRepository {
            return new ChromeTrustRepository(
                keys,
                new ChromeLocalStore(),
                trustLock,
                verifier,
                undefined,
                undefined,
                undefined,
                onStoreFailure,
            );
        },
        createEngineDeps(
            _handle: string,
            peerId: string,
            localInstallationId: Uint8Array,
            repository: ChromeTrustRepository,
            proofs: ProofRegistry,
        ): ClientEngineDeps {
            return {
                localInstallationId,
                expectedPeerId: peerId,
                isCurrent: () => false,
                handler: new ActivationEngine({ trust: repository, proofs }),
                lookupPhone: async (id) => {
                    const peers = await repository.peers();
                    const peer = peers.find((candidate) => candidate.installationId === id);
                    if (peer === undefined) return undefined;
                    return {
                        publicKey: bytes(peer.publicKey, 65),
                        state: peer.state,
                        // OTP2-CRY-019f: the public `ET` persisted with the pending,
                        // committed or active record binds the recovery keys.
                        et: bytes(peer.enrollmentTranscript, 32),
                    };
                },
                upgradeMirror: (id, proof) => repository.confirm(id, 'phone_active', proof),
                now: () => performance.now(),
                sign: async (message) => {
                    const identity = await keys.read();
                    if (identity === undefined) throw new Error('identity unavailable');
                    return normalizeLowS(
                        new Uint8Array(
                            await crypto.subtle.sign(
                                { name: 'ECDSA', hash: 'SHA-256' },
                                identity.privateKey,
                                message,
                            ),
                        ),
                    );
                },
            };
        },
    };
}

const SECONDARY_DISABLED = [
    'search-button',
    'stop-scan-button',
    'reconnect-button',
    'shutdown-button',
    'pair-button',
];

function renderSecondaryPage(
    document: Document,
    outcome: Extract<OwnershipClaimOutcome, { owner: false }>,
): void {
    const status = document.getElementById('status');
    if (status !== null) {
        status.dataset.phase = 'secondary';
        status.textContent =
            outcome.reason === 'claim-failed' || outcome.reason === 'storage'
                ? 'Could not verify connector ownership.'
                : 'Connector is already open in another tab.';
    }
    const hostStatus = document.getElementById('host-status');
    if (hostStatus !== null) {
        hostStatus.textContent = 'This tab is not connected to the Native Bridge.';
    }
    const guidance = document.getElementById('host-guidance');
    const text = document.getElementById('guidance-text');
    if (guidance !== null && text !== null) {
        text.textContent =
            outcome.ownerTab === undefined
                ? 'Only one connector tab may own the Native Bridge. Close this tab and use the existing connector.'
                : 'Only one connector tab may own the Native Bridge. The existing connector tab was focused.';
        guidance.hidden = false;
    }
    for (const id of SECONDARY_DISABLED) {
        const element = document.getElementById(id);
        if (element instanceof HTMLButtonElement) element.disabled = true;
    }
    // This tab has no codes and no phones to show.
    for (const id of ['codes-section', 'copy-section', 'phones-section']) {
        const element = document.getElementById(id);
        if (element !== null) element.hidden = true;
    }
}

function renderLifecycleUnavailable(document: Document): void {
    const status = document.getElementById('status');
    if (status) status.textContent = 'Connector lifecycle unavailable. Reload to retry.';
    document
        .getElementById('reconnect-button')
        ?.addEventListener('click', () => window.location.reload());
}

/**
 * Only the owner answers the launcher ping. Secondary/restored documents
 * therefore cannot be mistaken for the document that owns the host.
 */
function answerLauncherPing(): void {
    if (
        typeof chrome.runtime.onMessage?.addListener === 'function' &&
        typeof chrome.tabs?.getCurrent === 'function'
    ) {
        registerConnectorPing({
            runtime: chrome.runtime as unknown as ConnectorPingApi['runtime'],
            tabs: chrome.tabs as unknown as ConnectorPingApi['tabs'],
        });
    }
}

async function bootstrapOwnedConnector(): Promise<ConnectorApp | null> {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    if (typeof chrome === 'undefined' || typeof chrome.runtime?.connectNative !== 'function') {
        return null;
    }

    const guard = new BootstrapLifecycle(
        (name, callback) => {
            if (name === 'freeze' || name === 'resume') document.addEventListener(name, callback);
            else window.addEventListener(name, callback);
        },
        () => window.location.reload(),
    );
    window.addEventListener('pageshow', (event) => {
        if (event.persisted && guard.ended) window.location.reload();
    });
    const ownership = createChromeConnectorOwnership();
    const ownershipResult = await ownership.claim();
    guard.cleanup(() => {
        void ownership.release();
    });
    if (guard.ended) return null;
    if (!ownershipResult.owner) {
        renderSecondaryPage(document, ownershipResult);
        return null;
    }

    // OTP-10: the connector tab owns the bundled WASM pairing core; the MV3
    // service worker never loads it. Warm the module once, off the startup
    // path; a failure stays local to the pairing flow and never blocks the
    // host connection.
    void initPairingCore().catch(() => undefined);

    answerLauncherPing();

    const token = await activateGeneration(
        () => chrome.runtime.sendMessage({ type: 'veles.lifecycle.activate' }),
        () => ownership.release(),
    );
    if (guard.ended) return null;
    if (typeof token !== 'string') {
        await ownership.release();
        renderLifecycleUnavailable(document);
        return null;
    }
    let ended = false;
    let port: NativePortLike | null = null;
    const controller = new ConnectorController({
        connectNative: (hostName: string) => {
            if (ended) throw new Error('Connector generation ended');
            port = gateNativePort(
                chrome.runtime.connectNative(hostName) as unknown as NativePortLike,
                async () => {
                    if (ended) return false;
                    const result: unknown = await chrome.runtime.sendMessage({
                        type: 'veles.lifecycle.check',
                        token,
                    });
                    return (
                        !ended &&
                        typeof result === 'object' &&
                        result !== null &&
                        (result as { ok?: unknown }).ok === true
                    );
                },
                () => chrome.runtime.lastError,
            );
            return port;
        },
        lastError: () => chrome.runtime.lastError,
    });
    const sessionOptions = productionSessionOptions();
    let probe: DevelopmentProbe | null = null;
    if (__VELES_CHANNEL__ === 'development') {
        const { createDevelopmentProbe } = await import('./debug/probe');
        probe = createDevelopmentProbe(document);
    }
    const app = new ConnectorApp({
        controller,
        view: new DocumentConnectorView(document),
        system: browserSystem(navigator),
        copyText: (text) => navigator.clipboard.writeText(text),
        codes: sessionHistoryPorts(token),
        automaticCopy: automaticCopyPorts(token),
        session: probe === null ? sessionOptions : probe.sessionOptions(sessionOptions),
    });
    if (probe !== null && app.sessions !== null) {
        probe.install(app, app.sessions, controller);
    }
    if (__VELES_CHANNEL__ === 'development') {
        // The second compile-time-guarded dynamic import keeps the pairing panel in its own
        // development-only chunk; a production build folds both guards and emits neither.
        const { mountPairingPanel } = await import('./debug/pairing-panel');
        mountPairingPanel(document.body, {
            devices: () => app.pairingDevices,
            status: () => app.pairingState,
            trust: {
                // Every peer-management control is the revocation coordinator's own operation
                // (design D9): a debug Revoke, Mutual remove, Reset or Clear behaves exactly
                // like the production path, including terminating that peer's sessions.
                peers: () => app.peerSummaries(),
                revoke: (peerId: string) => app.revokePeer(peerId),
                removeMutually: (peerId: string) => app.removePeer(peerId),
                reset: () => app.resetTrust(),
                status: () => app.trustStatus,
            },
            confirm: (message: string) => window.confirm(message),
            start: (deviceHandle: string, code: string) => app.startPairing(deviceHandle, code),
            cancel: () => app.cancelPairing(),
            onChange: (listener: () => void) => controller.onChange(() => listener()),
        });
    }
    let stopRecords: () => void = () => undefined;
    if (__VELES_CHANNEL__ === 'development') {
        const { installSyntheticCopy } = await import('./debug/synthetic-copy');
        stopRecords = installSyntheticCopy({
            document,
            token,
            onRecord: (listener) => controller.onRecord(listener),
            ended: () => ended,
        });
    }
    const stopPurge = purgeOnVisible(document, app);
    const onPageHide = (): void => {
        if (ended) return;
        ended = true;
        app.stopCodes();
        // Invalidate synchronously before awaiting worker I/O or processing callbacks.
        port?.disconnect();
        stopRecords();
        stopPurge();
        probe?.dispose();
        app.dispose();
        productionApp = null;
        void chrome.runtime
            .sendMessage({ type: 'veles.lifecycle.end', token })
            .catch(() => undefined);
        void ownership.release();
    };
    guard.cleanup(onPageHide);
    productionApp = app;
    void app.start();
    return app;
}

export function bootstrapConnector(): Promise<ConnectorApp | null> {
    if (productionApp !== null) return Promise.resolve(productionApp);
    if (bootstrapInFlight !== null) return bootstrapInFlight;
    bootstrapInFlight = bootstrapOwnedConnector().finally(() => {
        bootstrapInFlight = null;
    });
    return bootstrapInFlight;
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => void bootstrapConnector(), {
            once: true,
        });
    } else {
        void bootstrapConnector();
    }
}

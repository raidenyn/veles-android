// OTP-10 Task 8: the enrollment link over BLE, outside `SessionManager`.
//
// The enrollment connection is not a reconnect session: it starts with a
// `pairing_request` and carries §4 pairing frames plus §5 enrollment records.
// This module deliberately depends only on the connector controller's transport
// surface (`connect`/`send`/`disconnect`/`onRecord`), never on
// `SessionManager` or its engines.
//
// A connector tab owns the link. `dispose()` is the tab-teardown path: it closes
// the client machine (including the core handle), deletes this enrollment's
// pending record per the OTP2-STA-010d connector-context rule, and disconnects
// the link.

import { DeviceType } from './enrollment';
import { PAIRING_FORCED_ERASURE_MS } from '../connector/limits';
import { ClientMachine, type ClientTrustRepository } from './client-machine';
import { PairingExecution, initPairingCore, type PairingCore } from './core';
import type { ProofRegistry } from './proofs';
import { QueueOverflow, SESSION_QUEUE_LIMIT, SerialQueue } from '../session/queue';
import type { ConnectorResult } from '../connector/port';
import type { WireEvent } from '../connector/protocol';

const DEFAULT_TICK_MS = 1000;

/**
 * How long the link stays open after the activation ack is sent, waiting for the phone to end the
 * enrollment connection. The phone closes it as its last act after verifying the ack
 * (OTP2-STA-010b), so the wait ends there in the normal case; the bound only covers a lost ack and
 * sits well below the phone's 30-second request-inactivity limit.
 */
export const ACTIVATION_HOLD_MS = 5_000;

type ConnectedEvent = Extract<WireEvent, { type: 'connected' }>;
type SentEvent = Extract<WireEvent, { type: 'sent' }>;
type DisconnectedEvent = Extract<WireEvent, { type: 'disconnected' }>;

/** The connector-controller surface the enrollment link needs. */
export interface PairingTransport {
    connect(target: { deviceHandle: string }): Promise<ConnectorResult<ConnectedEvent>>;
    send(
        connectionHandle: string,
        record: Uint8Array,
    ): ConnectorResult<SentEvent> | Promise<ConnectorResult<SentEvent>>;
    disconnect(connectionHandle: string): Promise<ConnectorResult<DisconnectedEvent>>;
    onRecord(
        listener: (record: { connectionHandle: string; bytes: Uint8Array }) => void,
    ): () => void;
    /**
     * Called once when this connection leaves the transport's snapshot, whatever removed it. A
     * handle the transport no longer holds calls the listener immediately.
     */
    onConnectionClosed(connectionHandle: string, listener: () => void): () => void;
}

export interface PairingLinkDeps {
    controller: PairingTransport;
    repo: ClientTrustRepository;
    /** Optional session-bound proof registry for the activation `complete` stage. */
    proofs?: ProofRegistry;
    code: string;
    deviceHandle: string;
    clock?: () => number;
    core?: PairingCore;
    label?: string;
    deviceType?: DeviceType;
    nonce?: () => Uint8Array;
    identityNonce?: () => Uint8Array;
    /** 0 disables the timeout tick (tests drive `machine.onTick()` directly). */
    tickIntervalMs?: number;
    setInterval?: (fn: () => void, ms: number) => unknown;
    clearInterval?: (handle: unknown) => void;
    setTimeout?: (fn: () => void, ms: number) => unknown;
    clearTimeout?: (handle: unknown) => void;
    init?: () => Promise<void>;
    /**
     * Startup cancellation, owned by the connector's attempt generation. `start`
     * checks it at every await boundary, and an inbound record is ignored once it
     * turns true, so a cancelled attempt never releases `pB` or processes a frame.
     */
    isCancelled?: () => boolean;
    /**
     * Startup abort, owned by the connector's trust teardown (a fail-closed recovery or an
     * explicit reset). It is deliberately distinct from `isCancelled`: an abort releases the
     * transport handle and the pairing core through `terminate()` and keeps every durable
     * record, while a user or connector-context cancellation disposes the attempt and deletes
     * its pending record (design D2/R8).
     */
    isAborted?: () => boolean;
    /** Test-only point-validation hook forwarded to the client machine. */
    validatePoint?: (point: Uint8Array) => Promise<unknown>;
    /** Called immediately after connect, before the first pairing frame is sent. */
    onConnected?: (connectionHandle: string) => void;
    /** Called once when the link stops, whatever the reason. */
    onEnded?: () => void;
}

/** A startup that observed its attempt cancelled before it could return a live link. */
export class PairingCancelled extends Error {
    constructor() {
        super('pairing startup cancelled');
        this.name = 'PairingCancelled';
    }
}

/**
 * A startup the connector's trust teardown stopped. It is a cancellation for every caller's
 * control flow, but its teardown is non-destructive: the durable pending record is kept.
 */
export class PairingAborted extends PairingCancelled {
    constructor() {
        super();
        this.name = 'PairingAborted';
    }
}

function defaultClock(): number {
    return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/** Throws when the connector no longer owns the startup; an abort wins over a cancellation. */
function requireOwned(isCancelled: () => boolean, isAborted: () => boolean): void {
    if (isAborted()) throw new PairingAborted();
    if (isCancelled()) throw new PairingCancelled();
}

/**
 * `isUnowned` stops the machine too: a record already in flight when the attempt is cancelled
 * or aborted must not complete the machine's asynchronous work either.
 */
function clientMachineFor(deps: PairingLinkDeps, isUnowned: () => boolean): ClientMachine {
    return new ClientMachine({
        core: deps.core ?? PairingExecution,
        repo: deps.repo,
        clock: deps.clock ?? defaultClock,
        code: deps.code,
        ...(deps.proofs === undefined ? {} : { proofs: deps.proofs }),
        ...(deps.label === undefined ? {} : { label: deps.label }),
        ...(deps.deviceType === undefined ? {} : { deviceType: deps.deviceType }),
        ...(deps.nonce === undefined ? {} : { nonce: deps.nonce }),
        ...(deps.identityNonce === undefined ? {} : { identityNonce: deps.identityNonce }),
        isCancelled: isUnowned,
        ...(deps.validatePoint === undefined ? {} : { validatePoint: deps.validatePoint }),
    });
}

/** One live enrollment attempt over the BLE link. */
export class PairingLink {
    readonly machine: ClientMachine;
    readonly connectionHandle: string;

    private readonly controller: PairingTransport;
    private readonly clearIntervalFn: (handle: unknown) => void;
    private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
    private readonly clearTimeoutFn: (handle: unknown) => void;
    private readonly onEnded: (() => void) | undefined;
    private readonly isCancelled: () => boolean;
    private readonly isAborted: () => boolean;
    private unsubscribe: (() => void) | null = null;
    private unsubscribeClose: (() => void) | null = null;
    private timer: unknown = null;
    private holdTimer: unknown = null;
    private eraseTimer: unknown = null;
    private erasureStarted = false;
    /** The link is holding after the ack: no records are processed until it finishes. */
    private draining = false;
    /** The transport reported this connection closed. */
    private peerClosed = false;
    /** The authenticated peer id, kept past activation so revocation can still select the link. */
    private rememberedPeerId: string | null = null;
    private disposed = false;
    private stopped = false;
    private ended = false;
    private readonly queue = new SerialQueue(SESSION_QUEUE_LIMIT);
    /** The one shared teardown for every concurrent `terminate()` caller. */
    private termination: Promise<void> | null = null;

    private constructor(
        controller: PairingTransport,
        connectionHandle: string,
        machine: ClientMachine,
        clearIntervalFn: (handle: unknown) => void,
        setTimeoutFn: (fn: () => void, ms: number) => unknown,
        clearTimeoutFn: (handle: unknown) => void,
        onEnded: (() => void) | undefined,
        isCancelled: () => boolean,
        isAborted: () => boolean,
    ) {
        this.controller = controller;
        this.connectionHandle = connectionHandle;
        this.machine = machine;
        this.clearIntervalFn = clearIntervalFn;
        this.setTimeoutFn = setTimeoutFn;
        this.clearTimeoutFn = clearTimeoutFn;
        this.onEnded = onEnded;
        this.isCancelled = isCancelled;
        this.isAborted = isAborted;
    }

    /**
     * Connects the selected phone, starts the client machine and sends the one
     * `pairing_request`. A failed connect or send leaves no handle or listener.
     * Cancellation is checked across every await, so a startup the connector no
     * longer owns releases the handle and the core instead of becoming live.
     */
    static async start(deps: PairingLinkDeps): Promise<PairingLink> {
        const isCancelled = deps.isCancelled ?? (() => false);
        const isAborted = deps.isAborted ?? (() => false);
        requireOwned(isCancelled, isAborted);
        await (deps.init ?? initPairingCore)();
        requireOwned(isCancelled, isAborted);
        // Construct (and validate the code/caps) before opening a link: a bad
        // request can never leave a connected BLE link without an owner.
        const machine = clientMachineFor(deps, () => isCancelled() || isAborted());
        const connected = await deps.controller.connect({ deviceHandle: deps.deviceHandle });
        if (!connected.ok) throw new Error('pairing connect failed');
        const handle = connected.event.connection_handle;
        // The connector owns the recovery ledger. Register the enrollment handle
        // before the first send, so a link that disappears during start can never
        // be mistaken for a lost session.
        deps.onConnected?.(handle);
        const link = new PairingLink(
            deps.controller,
            handle,
            machine,
            deps.clearInterval ?? ((timer) => globalThis.clearInterval(timer as never)),
            deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms)),
            deps.clearTimeout ?? ((timer) => globalThis.clearTimeout(timer as never)),
            deps.onEnded,
            isCancelled,
            isAborted,
        );
        // The transport is already connected: close it and erase the machine before anyone can
        // mistake this attempt for an installed link.
        if (link.isUnowned()) await link.rejectUnowned();
        // Subscribe the close signal before the first send: the phone can end the connection
        // before the activation ack's send resolves, and the hold must already know.
        link.unsubscribeClose = deps.controller.onConnectionClosed(handle, () => {
            link.peerClosed = true;
            if (link.draining) void link.finishHold(false);
            else link.eraseInTime();
        });
        link.unsubscribe = deps.controller.onRecord((record) => {
            if (record.connectionHandle !== handle) return;
            // `receive` drops the record and tears the link down when the attempt
            // was cancelled while this listener was live.
            void link.receive(record.bytes);
        });
        try {
            requireOwned(isCancelled, isAborted);
            await link.send(machine.start());
        } catch (error) {
            if (isAborted()) {
                // Abort is non-destructive: only the handle and the core are released.
                await link.terminate();
                throw new PairingAborted();
            }
            // A user or connector-context cancellation owns the pending-record cleanup.
            await link.dispose();
            throw error;
        }
        // An abort or a cancel that landed while the initial send was pending: `receive` may
        // already have torn the link down, so never install a timer or return an unowned link.
        if (link.isUnowned()) await link.rejectUnowned();
        link.startTicking(deps);
        return link;
    }

    /** True once the trust teardown or a cancellation took this attempt from the connector. */
    private isUnowned(): boolean {
        return this.isAborted() || this.isCancelled();
    }

    /**
     * Ends a startup the connector no longer owns. An abort is non-destructive: it releases the
     * handle and the core and keeps the durable record. A cancellation also deletes the
     * attempt's pending record.
     */
    private async rejectUnowned(): Promise<never> {
        if (this.isAborted()) {
            await this.terminate();
            throw new PairingAborted();
        }
        await this.dispose();
        throw new PairingCancelled();
    }

    private startTicking(deps: PairingLinkDeps): void {
        const tick = deps.tickIntervalMs ?? DEFAULT_TICK_MS;
        if (tick <= 0) return;
        const setIntervalFn = deps.setInterval ?? ((fn, ms) => globalThis.setInterval(fn, ms));
        this.timer = setIntervalFn(() => {
            void this.machine.onTick().then((abandoned) => {
                if (abandoned) void this.stop();
            });
        }, tick);
    }

    /**
     * The peer this enrollment is bound to once its identity record is verified, or
     * undefined while no peer identity is authenticated. Only this id selects the
     * link for a peer revocation (design D3).
     */
    boundPeerId(): string | undefined {
        const current = this.machine.boundPeerId();
        if (current !== undefined) return current;
        // Activation erases the machine's binding; a held link must stay selectable by a peer
        // revocation until it finishes.
        if (!this.activationCompleted() || this.stopped) return undefined;
        return this.rememberedPeerId ?? undefined;
    }

    /** The peer of a completed activation, also after the link stopped; else undefined. */
    completedPeerId(): string | undefined {
        if (!this.activationCompleted()) return undefined;
        return this.rememberedPeerId ?? undefined;
    }

    /** Keeps the last authenticated peer id; activation clears the machine's own copy. */
    private rememberPeerId(): void {
        const peerId = this.machine.boundPeerId();
        if (peerId !== undefined) this.rememberedPeerId = peerId;
    }

    /** Processes one record or pairing frame from this link's connection. */
    receive(bytes: Uint8Array): Promise<void> {
        return this.queue
            .run(() => this.process(bytes))
            .catch((error: unknown) => {
                if (!(error instanceof QueueOverflow)) throw error;
                // A full queue ends this pairing like a lost link; other phones are not touched.
                void this.terminate().catch(() => undefined);
            });
    }

    private async process(bytes: Uint8Array): Promise<void> {
        // A held link processes nothing: the phone answers a rejected ack with a reject frame
        // and a disconnect, and that must not re-classify a confirmed activation.
        if (this.disposed || this.stopped || this.draining) return;
        if (this.isUnowned()) {
            // The attempt must not process an offer or release `pB` (or a later confirmation).
            await this.releaseUnowned();
            return;
        }
        try {
            await this.exchange(bytes);
        } catch {
            if (this.isUnowned()) {
                // The attempt ended while the machine was doing asynchronous work: this is not
                // a link loss.
                await this.releaseUnowned();
                return;
            }
            // A transport failure tears the link down; erasure keeps any durable
            // pending record for the recovery path, exactly like link loss. A completed
            // activation is terminal: there is nothing live to erase and no failure to report.
            if (!this.activationCompleted()) await this.machine.onDisconnect();
            await this.stop();
        }
    }

    /** Hands one record to the machine and sends what it answers. */
    private async exchange(bytes: Uint8Array): Promise<void> {
        const frames = await this.machine.onFrame(bytes);
        this.rememberPeerId();
        if (this.isUnowned()) {
            // The machine was fenced mid-transition: drop the link instead of sending its frames.
            await this.releaseUnowned();
            return;
        }
        for (const frame of frames) await this.send(frame);
        // A verified prepare authorizes the activation commit, and the link
        // owns that step: `onFrame` deliberately returns no frame for it.
        if (this.machine.state === 'verified_prepare_ready') {
            if (this.isUnowned()) {
                await this.releaseUnowned();
                return;
            }
            await this.send(await this.machine.commit());
            this.rememberPeerId();
        }
        if (this.machine.closed || this.machine.failed) {
            if (this.activationCompleted()) this.armHold();
            else await this.stop();
        }
    }

    /**
     * Drops the link of an attempt the connector no longer owns, inside the frame queue. An abort
     * erases the machine and closes the handle without touching this enrollment's durable record;
     * a cancellation also deletes its pending record.
     */
    private async releaseUnowned(): Promise<void> {
        if (this.isAborted()) {
            this.abortInFlight();
            return;
        }
        await this.dispose();
    }

    /**
     * The non-destructive teardown of an abort observed inside this link's own frame queue. It
     * cannot be awaited here: `terminate()` waits for this very queue item to finish, so the
     * teardown is started and completes behind this frame.
     */
    private abortInFlight(): void {
        void this.terminate().catch(() => undefined);
    }

    /** User cancel: deletes the pending record and disconnects. False means cleanup failed. */
    async cancel(): Promise<boolean> {
        if (this.disposed) return true;
        this.stopped = true;
        this.eraseInTime();
        const cleaned = await this.machine.cancel();
        await this.stop();
        return cleaned;
    }

    /**
     * Connector-context loss (tab teardown): close the handle, delete this
     * enrollment's pending record per OTP2-STA-010d, and disconnect.
     */
    async dispose(): Promise<void> {
        if (this.disposed) return;
        this.disposed = true;
        this.stopped = true;
        this.clearTimers();
        this.eraseInTime();
        this.unsubscribe?.();
        this.unsubscribe = null;
        // Even after `abandon()` closed a dead link, tab teardown still deletes the
        // connector-context pending record.
        await this.machine.cancel();
        await this.stop();
    }

    /**
     * Peer revocation or fail-closed teardown (design D2/D3): close the handle and
     * erase the live enrollment material without touching any durable record. The
     * pending record stays for the recovery protocol; only `cancel()` and `dispose()`
     * delete it. Distinct from a user or connector-context cancellation for that
     * reason.
     */
    terminate(): Promise<void> {
        // Concurrent closePeer()/closeAll() calls must all wait for the same teardown:
        // returning early here would let a coordinator's sweep and fence release run
        // while enrollment secrets and persistence work are still live.
        if (this.termination !== null) return this.termination;
        if (this.disposed || this.stopped) return Promise.resolve();
        // Fence new inbound work first, then let any frame already being processed
        // finish before the keys are erased and the handle closes, so a record sealed
        // just before the teardown cannot cross the bridge after it (design D8).
        this.stopped = true;
        this.clearTimers();
        this.eraseInTime();
        this.unsubscribe?.();
        this.unsubscribe = null;
        // `drained` takes no queue slot, so a full queue does not refuse the teardown.
        const task = this.queue.drained().then(async () => {
            if (!this.activationCompleted()) await this.machine.onDisconnect();
            await this.stop();
        });
        this.termination = task;
        return task;
    }

    /**
     * Connection loss while the connector document still lives (for example a
     * native-host port death). OTP2-STA-010d ties pending-record deletion to
     * connector-context loss, so this closes the handle and erases live material
     * but keeps the durable pending record for the recovery protocol.
     */
    async abandon(): Promise<void> {
        await this.terminate();
    }

    /** Waits for every inbound frame queued so far (tests and teardown sequencing). */
    async settled(): Promise<void> {
        await this.queue.drained();
        await this.termination;
    }

    private async send(frame: Uint8Array): Promise<void> {
        // No outbound frame may leave once the attempt is cancelled or aborted, even when the
        // machine returned it just before the teardown was observed.
        if (this.isAborted() || this.isCancelled()) throw new PairingCancelled();
        const result = await this.controller.send(this.connectionHandle, frame);
        if (!result.ok) throw new Error('pairing send failed');
    }

    private async stop(disconnect = true): Promise<void> {
        this.stopped = true;
        this.clearTimers();
        this.clearEraseTimer();
        // Unsubscribe before the request: the `disconnected` reply to our own disconnect must not
        // re-enter the peer-close path.
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.unsubscribeClose?.();
        this.unsubscribeClose = null;
        if (disconnect) {
            try {
                await this.controller.disconnect(this.connectionHandle);
            } catch {
                // A dead port has already ended the link; nothing is left to close.
            }
        }
        this.notifyEnded();
    }

    /** True once the enrollment completed on the client: the record is active and keys are gone. */
    private activationCompleted(): boolean {
        return this.machine.closed && this.machine.state === 'active' && !this.machine.failed;
    }

    /**
     * Holds the link open after the activation ack: the phone ends the connection as its last act,
     * so its close is the delivery evidence. The wait lives outside the frame queue, so
     * `terminate()` is never delayed by it.
     */
    private armHold(): void {
        if (this.stopped || this.disposed || this.draining) return;
        this.draining = true;
        this.unsubscribe?.();
        this.unsubscribe = null;
        if (this.peerClosed) {
            void this.finishHold(false);
            return;
        }
        this.holdTimer = this.setTimeoutFn(() => void this.finishHold(true), ACTIVATION_HOLD_MS);
    }

    /**
     * Ends the hold: a peer close sends no disconnect request, the bound expiring sends exactly
     * one. Either way the machine stays `active` — a completed activation is terminal.
     */
    private async finishHold(disconnect: boolean): Promise<void> {
        if (this.stopped || this.disposed) return;
        this.clearTimers();
        await this.stop(disconnect);
    }

    private notifyEnded(): void {
        if (this.ended) return;
        this.ended = true;
        try {
            this.onEnded?.();
        } catch {
            // A completion subscriber must not break teardown.
        }
    }

    /**
     * The keys of a pairing that is ending are gone within the contract's cleanup limit, even
     * while a step of it still runs (design D1). The ordered end, when it comes first, clears
     * the timer; a second call changes nothing.
     */
    private eraseInTime(): void {
        if (this.erasureStarted) return;
        this.erasureStarted = true;
        this.eraseTimer = this.setTimeoutFn(() => {
            this.eraseTimer = null;
            this.machine.eraseNow();
        }, PAIRING_FORCED_ERASURE_MS);
    }

    private clearEraseTimer(): void {
        if (this.eraseTimer === null) return;
        this.clearTimeoutFn(this.eraseTimer);
        this.eraseTimer = null;
    }

    private clearTimers(): void {
        if (this.timer !== null) {
            this.clearIntervalFn(this.timer);
            this.timer = null;
        }
        if (this.holdTimer !== null) {
            this.clearTimeoutFn(this.holdTimer);
            this.holdTimer = null;
        }
    }
}

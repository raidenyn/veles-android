import type { ConnectorApp, ConnectorSessionOptions } from '../connector';
import type { ConnectorController } from '../connector/controller';
import type { SessionManager } from '../connector/sessions';
import { decodeOtpEvent, type OtpEventRecord } from '../delivery/records';
import { composeHandlers } from '../pairing/activation';
import { ProofRegistry } from '../pairing/proofs';
import type { ApplicationHandler } from '../session/engine';
import { hex, type InstallationIdentity } from '../trust/model';
import type { ChromeTrustRepository } from '../trust/repository';
import { injectActivePeer } from './inject';
import { createDebugReadout, type DebugReadout } from './readout';
import { RecordTrace, type Trace } from './record-trace';

/** One event as a hook returns it: a real event carries no content (design D9). */
export interface ProbeEvent extends OtpEventRecord {
    sessionIdPrefix: string;
}

/** The development-only connector hook. It is absent from production bundles. */
export interface VelesDebug {
    exportIdentity(): Promise<InstallationIdentity>;
    connect(deviceHandle: string, peerId: string): Promise<void>;
    injectPeer(id: string, pub: string): Promise<void>;
    /** The connector's own pull; rejects unless exactly one event came back. */
    pull(handle?: string): Promise<ProbeEvent>;
    /** The connector's own pull with all of its 0..5 events. */
    pullAll(handle?: string): Promise<ProbeEvent[]>;
    /** Records hashes of the protected records from now on. */
    startTrace(): void;
    trace(): Promise<Trace>;
}

declare global {
    var velesDebug: VelesDebug | undefined;
}

export interface DevelopmentProbe {
    /** Wraps the connector's session wiring with the probe's application handler. */
    sessionOptions(options: ConnectorSessionOptions): ConnectorSessionOptions;
    /** Installs `globalThis.velesDebug` and the debug readout after the app is constructed. */
    install(app: ConnectorApp, sessions: SessionManager, controller: ConnectorController): void;
    dispose(): void;
}

export interface DevelopmentProbeOptions {
    /**
     * Builds a repository over the SAME durable identity store and lock with an accept-all
     * verifier. The connector's own repository must never receive a permissive verifier.
     */
    createDebugRepository?: () => ChromeTrustRepository;
}

// The wire numbers are frozen (§7/§8.1). The probe repeats the one it needs, so the
// development chunk never imports the connector's entry module (which would force the
// production entry chunk into a hashed shared chunk).
const PUSH_EVENT_TYPE = 0x0203;

/**
 * A distinctive literal kept in this development-only module: `bundle.test.ts` asserts it is
 * absent from the production guard bundle, so the multi-event path cannot leak unnoticed.
 */
const PULL_ALL_MARKER = 'veles-debug-pullAll';
const SYNTHETIC_MERCHANT = 'Veles synthetic';
const SYNTHETIC_CURRENCY = 'XTS';
const REDACTED = '[redacted]';
/** The policy names of a blocked answer, by wire value (OTP2-REC-031). */
const BLOCKED_POLICY = ['unlocked_only', 'display_on'] as const;

function isSynthetic(event: OtpEventRecord): boolean {
    return event.merchant === SYNTHETIC_MERCHANT && event.currency === SYNTHETIC_CURRENCY;
}

function requireValue<T>(value: T | null, label: string): T {
    if (value === null) throw new Error(`debug probe: ${label} is not installed`);
    return value;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
    return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))));
}

/**
 * Development-channel probe (design D5). Installed only when `__VELES_CHANNEL__` is
 * `development`; the production build folds the guard and never bundles this module.
 */
export function createDevelopmentProbe(
    document: Document,
    options: DevelopmentProbeOptions = {},
): DevelopmentProbe {
    const readout: DebugReadout = createDebugReadout(document);
    let makeRepository: ConnectorSessionOptions['createRepository'] | null = null;
    let debugRepository: ChromeTrustRepository | null = null;
    let app: ConnectorApp | null = null;
    let sessions: SessionManager | null = null;
    let installed = false;
    let recording: { trace: RecordTrace; stopNames: () => void } | null = null;
    /** The label of the phone of each link, kept after the link closed. */
    const phones = new Map<string, string>();
    let naming: Promise<void> = Promise.resolve();
    let tracing = false;

    async function namePhones(): Promise<void> {
        const open = requireSessions().authenticatedSessions();
        const peers = await requireValue(app, 'connector').peerSummaries();
        for (const session of open) {
            const peer = peers.find((each) => each.installationId === session.peerId);
            if (peer !== undefined) phones.set(session.handle, peer.label);
        }
    }

    function nameSoon(): void {
        if (!tracing) return;
        naming = naming.then(namePhones).catch(() => undefined);
    }

    function prefixOf(handle: string): string {
        const session = requireSessions()
            .authenticatedSessions()
            .find((candidate) => candidate.handle === handle);
        return session === undefined ? '' : hex(session.sessionIdPrefix);
    }

    /** Shows a synthetic event that is still alive; nothing else reaches the page. */
    function show(event: OtpEventRecord, sessionIdPrefix: string): void {
        // OTP2-REC-030a: a remaining lifetime of 0 is already expired.
        if (!isSynthetic(event) || event.remainingLifetime === 0) return;
        readout.show({ marker: event.code, eventId: event.eventId, sessionIdPrefix });
    }

    /**
     * The connector stores and acknowledges a push; the probe only observes it, after that
     * handler, so it never sees a malformed one.
     */
    function probeHandler(handle: string, peerId: string): ApplicationHandler {
        return {
            handles: (type) => type === PUSH_EVENT_TYPE,
            handle: async (_type, body) => {
                show(decodeOtpEvent(body, peerId), prefixOf(handle));
            },
        };
    }

    function requireRepository(): ChromeTrustRepository {
        if (debugRepository !== null) return debugRepository;
        if (options.createDebugRepository !== undefined) {
            debugRepository = options.createDebugRepository();
        } else {
            const factory = requireValue(makeRepository, 'repository factory');
            // The development repository is for injected debug peers only: it never
            // supplies activation proofs to the production session repository.
            debugRepository = factory(async () => true, new ProofRegistry());
        }
        return debugRepository;
    }

    function requireSessions(): SessionManager {
        return requireValue(sessions, 'session manager');
    }

    function fullSessions(): { handle: string }[] {
        return requireSessions()
            .authenticatedSessions()
            .filter((session) => session.sessionClass === 'FULL');
    }

    function targetHandle(handle: string | undefined): string {
        const full = fullSessions();
        if (handle !== undefined) {
            if (!full.some((session) => session.handle === handle)) {
                throw new Error(`debug probe: session ${handle} is not an open full session`);
            }
            return handle;
        }
        if (full.length !== 1) {
            throw new Error(
                `debug probe: expected exactly one open full session, found ${full.length}`,
            );
        }
        return full[0].handle;
    }

    const hook: VelesDebug = {
        async exportIdentity() {
            return requireSessions().repository.identity();
        },
        async connect(deviceHandle, peerId) {
            if (app === null) throw new Error('debug probe: connector is not installed');
            await app.handleAction({ type: 'connect', deviceHandle, peerId });
        },
        async injectPeer(id, pub) {
            await injectActivePeer(requireRepository(), id, pub);
        },
        async pull(handle) {
            const events = await pullEvents(handle, 'pull');
            const [event] = events;
            if (event === undefined || events.length !== 1) {
                throw new Error(`debug probe: expected exactly one event, got ${events.length}`);
            }
            return event;
        },
        startTrace() {
            tracing = true;
            phones.clear();
            requireValue(recording, 'record trace').trace.start();
        },
        async trace() {
            nameSoon();
            await naming;
            return requireValue(recording, 'record trace').trace.read(Object.fromEntries(phones));
        },
        async pullAll(handle) {
            // The marker literal is how `bundle.test.ts` proves this path is dev-only.
            return pullEvents(handle, PULL_ALL_MARKER);
        },
    };

    async function pullEvents(handle: string | undefined, name: string): Promise<ProbeEvent[]> {
        if (app === null) throw new Error('debug probe: connector is not installed');
        const target = targetHandle(handle);
        // Read first: the session may be gone when the answer arrives.
        const sessionIdPrefix = prefixOf(target);
        let outcome;
        try {
            outcome = await app.pullRecent(target);
        } catch (error) {
            readout.clear();
            throw error;
        }
        if (outcome.kind === 'blocked') {
            throw new Error(`debug probe: ${name} is blocked by ${BLOCKED_POLICY[outcome.policy]}`);
        }
        return outcome.events.map((event) => {
            show(event, sessionIdPrefix);
            return isSynthetic(event)
                ? { ...event, sessionIdPrefix }
                : {
                      ...event,
                      code: REDACTED,
                      merchant: REDACTED,
                      amountMagnitude: 0n,
                      sessionIdPrefix,
                  };
        });
    }

    return {
        sessionOptions(base) {
            makeRepository = base.createRepository;
            return {
                createRepository(verifier, proofs, onStoreFailure) {
                    return base.createRepository(verifier, proofs, onStoreFailure);
                },
                createEngineDeps(handle, peerId, localInstallationId, repository, proofs) {
                    const baseDeps = base.createEngineDeps(
                        handle,
                        peerId,
                        localInstallationId,
                        repository,
                        proofs,
                    );
                    return {
                        ...baseDeps,
                        // Keep the main activation handler under the debug probe.
                        handler: composeHandlers(baseDeps.handler, probeHandler(handle, peerId)),
                    };
                },
            };
        },

        install(application, manager, controller) {
            if (installed) return;
            installed = true;
            app = application;
            sessions = manager;
            recording = {
                trace: new RecordTrace(controller, sha256Hex, Date.now),
                stopNames: controller.onRecord(nameSoon),
            };
            globalThis.velesDebug = hook;
        },

        dispose() {
            tracing = false;
            recording?.stopNames();
            recording?.trace.dispose();
            recording = null;
            app = null;
            sessions = null;
            if (globalThis.velesDebug === hook) delete globalThis.velesDebug;
        },
    };
}

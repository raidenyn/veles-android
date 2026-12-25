import type { ApplicationHandler, SessionContext } from '../session/engine';
import { SessionReject } from '../session/reject';
import { RecordType, SessionClass } from '../session/wire';
import type { OtpHistory, PullAnchor } from './history';
import {
    decodeOtpEvent,
    decodePolicyState,
    decodePullEvents,
    encodeEventAck,
    type OtpEventRecord,
} from './records';

/** How long a phone may take to answer a pull before its session is closed. */
export const PULL_RESPONSE_TIMEOUT_MS = 10_000;

export type PullState =
    | { kind: 'pulling' }
    | { kind: 'received'; count: number }
    | { kind: 'empty' }
    | { kind: 'pushed' }
    | { kind: 'blocked'; policy: 0 | 1 };

export type PullOutcome =
    | { kind: 'events'; events: readonly OtpEventRecord[] }
    | { kind: 'blocked'; policy: 0 | 1 };

export interface PullClientDeps {
    history: OtpHistory;
    send(handle: string, type: number, body: Uint8Array): Promise<void>;
    close(handle: string): void;
    onChange(): void;
    /** The session of [handle] failed; it must not be reconnected automatically. */
    onFailed(handle: string): void;
    /** A pull of [handle] was answered, with events or with a blocked report. */
    onAnswered(handle: string): void;
    /** The code that this delivery offers for copying: the newest of a pull, or a new push. */
    onCopyable(event: OtpEventRecord): void;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/**
 * Session ends that say nothing against the phone: an outstanding pull is only interrupted, and the
 * next session pulls again.
 */
const INTERRUPTIONS = new Set([
    'link_lost',
    'connection_closed',
    'port_closed',
    'closed',
    'revoked',
    'removal',
    'removal_timeout',
    'send_failed',
    'idle',
    'resource_exhausted',
    // A lost, repeated or reordered record: the connector reconnects and pulls again.
    'record_invalid',
    // A repeated push, which this side ends the session for.
    'close_after_reply',
]);

/** The rejection texts of a pull promise. None holds anything from a record. */
type Rejection = 'failed' | 'interrupted' | 'cleared' | 'not sent' | 'no full session';

function rejection(reason: Rejection): Error {
    return new Error(`pull: ${reason}`);
}

interface Pending {
    anchor: PullAnchor;
    promise: Promise<PullOutcome>;
    resolve(outcome: PullOutcome): void;
    reject(error: Error): void;
    timer: unknown;
}

interface Session {
    phoneId: string;
    /** Taken when the session opened: a push restores nothing that was removed since. */
    opened: PullAnchor;
    pending: Pending | null;
    state: PullState | undefined;
    failed: boolean;
    /** The events this session pushed, to tell a repeat from a new push. */
    pushed: Set<string>;
    /** The events this session pulled, so that a push of one of them offers no copy. */
    pulled: Set<string>;
    /** The last push was a repeat, so this session ends once it is acknowledged. */
    repeated: boolean;
    /** An acknowledgement left this session: from then on a lost record can silence the phone. */
    acknowledged: boolean;
    /** This side ended the session because such a phone did not answer. */
    silent: boolean;
}

/**
 * The one owner of a session's delivery: a full session asks once when it opens, the user may ask
 * again, at most one request per session is unanswered, the phone may push an event at any time,
 * and every record is checked whole before it is used.
 */
export class PullClient {
    private readonly sessions = new Map<string, Session>();

    constructor(private readonly deps: PullClientDeps) {}

    handlerFor(handle: string, phoneId: string): ApplicationHandler {
        const handles = (type: number) =>
            type === RecordType.PULL_EVENTS ||
            type === RecordType.PUSH_EVENT ||
            type === RecordType.PHONE_POLICY_STATE;
        return {
            handles,
            // The engine always asks for the session instance.
            handle: () => Promise.reject(new SessionReject()),
            forSession: (context: SessionContext): ApplicationHandler => {
                const full = context.sessionClass === SessionClass.FULL;
                let session: Session | null = null;
                return {
                    handles,
                    handle: async (type, body, reply) => {
                        if (session === null) throw new SessionReject();
                        await this.answer(handle, session, type, body, reply);
                    },
                    // The phone repeats a push only when it missed the acknowledgement. It then
                    // ends its side, which does not drop the link, so this side ends the session.
                    closeAfterReply: (type) =>
                        type === RecordType.PUSH_EVENT && session?.repeated === true,
                    unprompted: () => {
                        if (!full) return [];
                        session = {
                            phoneId,
                            opened: this.deps.history.begin(phoneId),
                            pending: null,
                            state: undefined,
                            failed: false,
                            pushed: new Set(),
                            pulled: new Set(),
                            repeated: false,
                            acknowledged: false,
                            silent: false,
                        };
                        this.sessions.set(handle, session);
                        this.start(handle, session);
                        return [{ type: RecordType.PULL_REQUEST, body: new Uint8Array(0) }];
                    },
                };
            },
        };
    }

    /** Asks again; while a pull is unanswered, this is that pull. */
    pull(handle: string): Promise<PullOutcome> {
        const session = this.sessions.get(handle);
        if (session === undefined || session.failed) {
            return Promise.reject(rejection('no full session'));
        }
        if (session.pending !== null) return session.pending.promise;
        const pending = this.start(handle, session);
        void this.deps.send(handle, RecordType.PULL_REQUEST, new Uint8Array(0)).catch(() => {
            if (session.pending !== pending) return;
            this.finish(session);
            session.state = undefined;
            pending.reject(rejection('not sent'));
            this.deps.onChange();
        });
        return pending.promise;
    }

    /** True for a full session, the only kind that pulls and receives pushes. */
    has(handle: string): boolean {
        return this.sessions.has(handle);
    }

    state(handle: string): PullState | undefined {
        return this.sessions.get(handle)?.state;
    }

    /** Resolves when no pull of [handle] is outstanding; never rejects. */
    settled(handle: string): Promise<void> {
        const pending = this.sessions.get(handle)?.pending;
        if (pending === undefined || pending === null) return Promise.resolve();
        return pending.promise.then(
            () => undefined,
            () => undefined,
        );
    }

    /** True when this side ended the session for a silence that a new session can repair. */
    sessionClosed(handle: string, reason: string): boolean {
        const session = this.sessions.get(handle);
        if (session === undefined) return false;
        if (session.pending !== null) {
            if (INTERRUPTIONS.has(reason)) {
                const pending = session.pending;
                this.finish(session);
                pending.reject(rejection('interrupted'));
            } else {
                this.fail(handle, session);
            }
        }
        this.sessions.delete(handle);
        this.deps.onChange();
        return session.silent;
    }

    dispose(): void {
        for (const session of this.sessions.values()) {
            const pending = session.pending;
            if (pending === null) continue;
            this.finish(session);
            pending.reject(rejection('interrupted'));
        }
        this.sessions.clear();
    }

    private start(handle: string, session: Session): Pending {
        let resolve!: (outcome: PullOutcome) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<PullOutcome>((settle, fail) => {
            resolve = settle;
            reject = fail;
        });
        // The opening pull has no caller, so its rejection must not go unhandled.
        promise.catch(() => undefined);
        const pending: Pending = {
            // Taken before the request leaves, so a lifetime never counts from later.
            anchor: this.deps.history.begin(session.phoneId),
            promise,
            resolve,
            reject,
            timer: this.deps.setTimeout(() => {
                if (session.pending !== pending) return;
                this.unanswered(handle, session);
                this.deps.onChange();
                this.deps.close(handle);
            }, PULL_RESPONSE_TIMEOUT_MS),
        };
        session.pending = pending;
        session.state = { kind: 'pulling' };
        this.deps.onChange();
        return pending;
    }

    /** Ends the outstanding pull's timer. The caller settles its promise. */
    private finish(session: Session): void {
        if (session.pending === null) return;
        this.deps.clearTimeout(session.pending.timer);
        session.pending = null;
    }

    private fail(handle: string, session: Session): void {
        const pending = session.pending;
        this.finish(session);
        session.state = undefined;
        pending?.reject(rejection('failed'));
        if (session.failed) return;
        session.failed = true;
        this.deps.onFailed(handle);
    }

    /**
     * A phone that missed a record ends its side without dropping the link, so after an
     * acknowledgement silence may be a lost record: the pull is interrupted, not failed.
     */
    private unanswered(handle: string, session: Session): void {
        if (!session.acknowledged) {
            this.fail(handle, session);
            return;
        }
        const pending = session.pending;
        this.finish(session);
        session.state = undefined;
        session.silent = true;
        pending?.reject(rejection('interrupted'));
    }

    private acknowledge(
        session: Session,
        eventId: string,
        reply: (type: number, body: Uint8Array) => Promise<void>,
    ): Promise<void> {
        session.acknowledged = true;
        return reply(RecordType.EVENT_ACK, encodeEventAck(session.phoneId, eventId));
    }

    private refuse(handle: string, session: Session): never {
        this.fail(handle, session);
        this.deps.onChange();
        throw new SessionReject();
    }

    private async answer(
        handle: string,
        session: Session,
        type: number,
        body: Uint8Array,
        reply: (type: number, body: Uint8Array) => Promise<void>,
    ): Promise<void> {
        if (type === RecordType.PHONE_POLICY_STATE) {
            this.policyAnswer(handle, session, body);
            return;
        }
        if (type === RecordType.PUSH_EVENT) {
            await this.pushed(handle, session, body, reply);
            return;
        }
        let events: OtpEventRecord[];
        try {
            events = decodePullEvents(body, session.phoneId);
        } catch {
            this.refuse(handle, session);
        }
        const pending = session.pending;
        if (pending === null) this.refuse(handle, session);
        const stored = this.deps.history.merge(pending.anchor, events);
        this.finish(session);
        if (!stored) {
            session.state = undefined;
            pending.reject(rejection('cleared'));
            this.deps.onChange();
            return;
        }
        for (const event of events) session.pulled.add(event.eventId);
        const count = events.filter((event) => event.remainingLifetime > 0).length;
        session.state = count > 0 ? { kind: 'received', count } : { kind: 'empty' };
        // Settled before the first acknowledgement, so a refresh from a listener is a new pull.
        pending.resolve({ kind: 'events', events });
        this.deps.onAnswered(handle);
        this.deps.onChange();
        this.offerNewest(pending.anchor, events);
        for (const event of events) {
            await this.acknowledge(session, event.eventId, reply);
        }
    }

    /** Stored before it is acknowledged, also when it is already known or expired. */
    private async pushed(
        handle: string,
        session: Session,
        body: Uint8Array,
        reply: (type: number, body: Uint8Array) => Promise<void>,
    ): Promise<void> {
        const anchor = this.deps.history.arrived(session.opened);
        let event: OtpEventRecord;
        try {
            event = decodeOtpEvent(body, session.phoneId);
        } catch {
            this.refuse(handle, session);
        }
        session.repeated = session.pushed.has(event.eventId);
        const fresh = this.isNewPush(session, event);
        session.pushed.add(event.eventId);
        if (!this.deps.history.merge(anchor, [event])) return;
        if (session.pending === null && event.remainingLifetime > 0) {
            session.state = { kind: 'pushed' };
            this.deps.onChange();
        }
        if (fresh) this.deps.onCopyable(event);
        await this.acknowledge(session, event.eventId, reply);
    }

    /** Longest remaining lifetime, a tie the later one; only an event that is still live. */
    private offerNewest(anchor: PullAnchor, events: readonly OtpEventRecord[]): void {
        let newest: OtpEventRecord | null = null;
        for (const event of events) {
            if (!this.deps.history.isLive(anchor, event)) continue;
            if (newest === null || event.remainingLifetime >= newest.remainingLifetime) {
                newest = event;
            }
        }
        if (newest !== null) this.deps.onCopyable(newest);
    }

    /** Read before the merge: a new push is not held and this session never brought it. */
    private isNewPush(session: Session, event: OtpEventRecord): boolean {
        return (
            event.remainingLifetime > 0 &&
            !this.deps.history.has(event) &&
            !session.pushed.has(event.eventId) &&
            !session.pulled.has(event.eventId)
        );
    }

    private policyAnswer(handle: string, session: Session, body: Uint8Array): void {
        let report;
        try {
            report = decodePolicyState(body);
        } catch {
            this.refuse(handle, session);
        }
        const pending = session.pending;
        // A notice, or a response that nothing waits for, is only an observation.
        if (!report.responseToPull || pending === null) return;
        if (report.eligible || report.policy === 2) this.refuse(handle, session);
        this.finish(session);
        session.state = { kind: 'blocked', policy: report.policy };
        pending.resolve({ kind: 'blocked', policy: report.policy });
        this.deps.onAnswered(handle);
        this.deps.onChange();
    }
}

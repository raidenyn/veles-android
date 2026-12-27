import { expect } from 'vitest';

import type { NativePortLike } from '../../src/connector/port';
import { OutgoingAudit, type AuditViolation } from './contract-oracle';

export interface MockPortOptions {
    /** Why this port posts no envelopes; it is not audited. */
    unaudited?: string;
}

const audited: { port: MockNativePort; test: string }[] = [];
// Taken when the module loads, so that a test with fake timers cannot replace it.
const nextTurn = globalThis.setImmediate;

/** The violations of all ports since the last call, each with the test that made the port. */
export function takeViolations(): (AuditViolation & { test: string })[] {
    return audited.flatMap(({ port, test }) =>
        port.audit.violations.splice(0).map((violation) => ({ ...violation, test })),
    );
}

/** Like `takeViolations`, after the events and posts that are still on their way. */
export async function settledViolations(): Promise<ReturnType<typeof takeViolations>> {
    await Promise.all(audited.map(({ port }) => port.drain()));
    await new Promise((resolve) => nextTurn(resolve));
    return takeViolations();
}

/**
 * Asynchronous Native Messaging port double.
 *
 * `nextPosted()` resolves only after the connector has actually posted a
 * message, so tests never read a request id before the post occurred. Inbound
 * host events and disconnect callbacks are delivered through a promise chain;
 * `drain()` waits for everything queued so far. `lastError` exists only while
 * the disconnect callback runs, matching Chrome's callback-scoped runtime
 * error.
 */
export class MockNativePort implements NativePortLike {
    readonly posted: unknown[] = [];
    lastError?: { message?: string };

    private readonly messageListeners: ((message: unknown) => void)[] = [];
    private readonly disconnectListeners: (() => void)[] = [];
    private readonly postedWaiters: ((message: Record<string, unknown>) => void)[] = [];
    private delivered = 0;
    private delivery: Promise<void> = Promise.resolve();

    readonly audit = new OutgoingAudit();
    private readonly unaudited: boolean;

    constructor(options: MockPortOptions = {}) {
        this.unaudited = options.unaudited !== undefined;
        if (!this.unaudited) {
            audited.push({ port: this, test: expect.getState().currentTestName ?? '' });
        }
    }

    readonly onMessage = {
        addListener: (listener: (message: unknown) => void): void => {
            this.messageListeners.push(listener);
        },
    };

    readonly onDisconnect = {
        addListener: (listener: () => void): void => {
            this.disconnectListeners.push(listener);
        },
    };

    postMessage(message: unknown): void {
        if (!this.unaudited) this.audit.posted(message);
        this.posted.push(message);
        this.flushPostedWaiters();
    }

    nextPosted(): Promise<Record<string, unknown>> {
        if (this.delivered < this.posted.length) {
            const message = this.posted[this.delivered];
            this.delivered += 1;
            return Promise.resolve(message as Record<string, unknown>);
        }
        return new Promise((resolve) => {
            this.postedWaiters.push(resolve);
        });
    }

    emit(value: unknown): Promise<void> {
        this.delivery = this.delivery.then(() => {
            this.audit.received(value);
            for (const listener of [...this.messageListeners]) listener(value);
        });
        return this.delivery;
    }

    disconnect(lastErrorMessage?: string): Promise<void> {
        this.delivery = this.delivery.then(() => {
            this.audit.ended();
            this.lastError =
                lastErrorMessage === undefined ? undefined : { message: lastErrorMessage };
            try {
                for (const listener of [...this.disconnectListeners]) listener();
            } finally {
                this.lastError = undefined;
            }
        });
        return this.delivery;
    }

    /** A last message and the end in one turn, so that no promise continuation runs between them. */
    emitThenDisconnect(value: unknown, lastErrorMessage: string): Promise<void> {
        const sent = this.emit(value);
        this.delivery = Promise.resolve();
        const ended = this.disconnect(lastErrorMessage);
        return Promise.all([sent, ended]).then(() => undefined);
    }

    drain(): Promise<void> {
        return this.delivery;
    }

    private flushPostedWaiters(): void {
        while (this.postedWaiters.length > 0 && this.delivered < this.posted.length) {
            const waiter = this.postedWaiters.shift();
            if (waiter === undefined) return;
            const message = this.posted[this.delivered];
            this.delivered += 1;
            waiter(message as Record<string, unknown>);
        }
    }
}

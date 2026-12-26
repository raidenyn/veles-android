// Test-only independent oracle for outgoing connector envelopes.
//
// This deliberately does not call the production request validator. Its field
// sets, patterns and byte bounds are transcribed from the frozen
// `protocol/v1/envelope.schema.json` plus the normative UTF-8 byte rules in
// `protocol/docs/veles-v1.md`, so a production serializer regression cannot
// validate itself.

const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const HANDLE = /^[0-9a-f]{16}$/;
const SERVICE_UUID = '8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51';

type Message = Record<string, unknown>;

function fail(message: string): never {
    throw new Error(`outgoing envelope: ${message}`);
}

function exactKeys(message: Message, required: string[], optional: string[] = []): void {
    const allowed = new Set([...required, ...optional]);
    for (const key of required) {
        if (!Object.hasOwn(message, key)) fail(`missing ${key}`);
    }
    for (const key of Object.keys(message)) {
        if (!allowed.has(key)) fail(`unexpected field ${key}`);
        if (message[key] === null || message[key] === undefined) fail(`null/undefined ${key}`);
    }
}

function requestId(message: Message): void {
    if (typeof message.request_id !== 'string' || !REQUEST_ID.test(message.request_id)) {
        fail('request_id pattern');
    }
}

function handle(value: unknown, field: string): void {
    if (typeof value !== 'string' || !HANDLE.test(value)) fail(`${field} pattern`);
}

function platformHint(value: unknown): void {
    if (typeof value !== 'string') fail('platform_hint type');
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes < 1 || bytes > 256) fail('platform_hint byte length');
    if (
        [...value].some((character) => {
            const code = character.codePointAt(0) ?? 0;
            return code <= 0x1f || code === 0x7f;
        })
    ) {
        fail('platform_hint control character');
    }
}

function canonicalBase64(value: unknown, min: number, max: number): void {
    if (typeof value !== 'string') fail('record_base64 type');
    if (value.length % 4 !== 0) fail('record_base64 padding shape');
    const decoded = Buffer.from(value, 'base64');
    if (decoded.toString('base64') !== value) fail('record_base64 non-canonical');
    if (decoded.length < min || decoded.length > max) fail('record_base64 decoded length');
}

function apiVersion(message: Message, postReady: boolean): void {
    if (!postReady) {
        if (Object.hasOwn(message, 'api_version')) fail('hello must not carry api_version');
        return;
    }
    if (message.api_version !== 1) fail('post-ready api_version must be 1');
}

function apiOffer(message: Message): void {
    const versions = message.api_versions;
    const range = message.api_version_range;
    if ((versions === undefined) === (range === undefined)) {
        fail('hello must carry exactly one API offer');
    }
    if (versions !== undefined) {
        if (!Array.isArray(versions) || versions.length !== 1 || versions[0] !== 1) {
            fail('hello api_versions');
        }
    } else if (typeof range !== 'object' || range === null || Array.isArray(range)) {
        fail('hello api_version_range');
    } else {
        const { min, max, ...rest } = range as Record<string, unknown>;
        if (Object.keys(rest).length !== 0 || min !== 1 || max !== 1) {
            fail('hello api_version_range values');
        }
    }
}

export function assertOutgoingEnvelope(value: unknown, options: { postReady: boolean }): void {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail('not an object');
    }
    const message = value as Message;
    if (message.envelope_version !== 1) fail('envelope_version');
    const type = message.type;
    if (typeof type !== 'string') fail('type');

    switch (type) {
        case 'hello': {
            exactKeys(
                message,
                ['envelope_version', 'type', 'request_id'],
                ['api_versions', 'api_version_range'],
            );
            requestId(message);
            apiVersion(message, false);
            apiOffer(message);
            return;
        }
        case 'start_scan':
            exactKeys(message, [
                'envelope_version',
                'type',
                'request_id',
                'api_version',
                'service_uuid',
            ]);
            requestId(message);
            apiVersion(message, options.postReady);
            if (message.service_uuid !== SERVICE_UUID) fail('service_uuid');
            return;
        case 'stop_scan':
            exactKeys(message, [
                'envelope_version',
                'type',
                'request_id',
                'api_version',
                'scan_handle',
            ]);
            requestId(message);
            apiVersion(message, options.postReady);
            handle(message.scan_handle, 'scan_handle');
            return;
        case 'connect': {
            exactKeys(
                message,
                ['envelope_version', 'type', 'request_id', 'api_version'],
                ['device_handle', 'platform_hint'],
            );
            requestId(message);
            apiVersion(message, options.postReady);
            const hasDevice = Object.hasOwn(message, 'device_handle');
            const hasHint = Object.hasOwn(message, 'platform_hint');
            if (hasDevice === hasHint) fail('connect must carry exactly one target');
            if (hasDevice) handle(message.device_handle, 'device_handle');
            else platformHint(message.platform_hint);
            return;
        }
        case 'disconnect':
            exactKeys(message, [
                'envelope_version',
                'type',
                'request_id',
                'api_version',
                'connection_handle',
            ]);
            requestId(message);
            apiVersion(message, options.postReady);
            handle(message.connection_handle, 'connection_handle');
            return;
        case 'send':
            exactKeys(message, [
                'envelope_version',
                'type',
                'request_id',
                'api_version',
                'connection_handle',
                'record_base64',
            ]);
            requestId(message);
            apiVersion(message, options.postReady);
            handle(message.connection_handle, 'connection_handle');
            canonicalBase64(message.record_base64, 1, 5120);
            return;
        case 'shutdown':
            exactKeys(message, ['envelope_version', 'type', 'request_id', 'api_version']);
            requestId(message);
            apiVersion(message, options.postReady);
            return;
        default:
            fail(`unexpected outgoing type ${type}`);
    }
}

// ---------------------------------------------------------------------------
// The auditor follows one port in both directions and keeps its own state.

export type AuditKind = 'shape' | 'negotiation' | 'version' | 'request-id' | 'handle' | 'end';

/** Never holds a value of the message: only what was wrong. */
export interface AuditViolation {
    kind: AuditKind;
    type: string;
    detail: string;
}

export type HandleKind = 'scan' | 'device' | 'connection';

const ERROR_CODES = new Set([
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
]);
const STAGE = /^[a-z0-9_]{1,32}$/;
const CAPABILITY = 'veles_record_v1';

const isObject = (value: unknown): value is Message =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isHandle = (value: unknown): value is string =>
    typeof value === 'string' && HANDLE.test(value);
const isId = (value: unknown): value is string =>
    typeof value === 'string' && REQUEST_ID.test(value);

function usableReady(message: Message, helloId: string | null): boolean {
    const { capabilities, bridge_version: bridge, platform } = message;
    return (
        message.envelope_version === 1 &&
        message.api_version === 1 &&
        message.request_id === helloId &&
        typeof bridge === 'string' &&
        bridge.length > 0 &&
        (platform === 'windows' || platform === 'macos') &&
        Array.isArray(capabilities) &&
        capabilities.every((each) => each === CAPABILITY) &&
        capabilities.length <= 1
    );
}

type Phase = 'new' | 'hello' | 'ready' | 'refused';

export class OutgoingAudit {
    readonly violations: AuditViolation[] = [];
    private phase: Phase = 'new';
    private helloId: string | null = null;
    private shutDown = false;
    private portEnded = false;
    private readonly outstanding = new Set<string>();
    /** A handle maps to false once it ended. */
    private readonly handles = {
        scan: new Map<string, boolean>(),
        device: new Map<string, boolean>(),
        connection: new Map<string, boolean>(),
    };

    posted(message: unknown): void {
        const type = isObject(message) && typeof message.type === 'string' ? message.type : '';
        const violation = this.check(isObject(message) ? message : {});
        if (violation !== null) {
            this.violations.push({ kind: violation[0], type, detail: violation[1] });
        }
        if (isObject(message)) this.track(message);
    }

    received(event: unknown): void {
        if (!isObject(event) || event.envelope_version !== 1) return;
        if (this.phase === 'hello') this.negotiate(event);
        else if (this.phase === 'ready' && event.api_version === 1) this.apply(event);
    }

    ended(): void {
        this.portEnded = true;
    }

    /** For a test or a log that starts in the middle of a session. */
    issue(kind: HandleKind, handle: string): void {
        this.handles[kind].set(handle, true);
    }

    private check(message: Message): [AuditKind, string] | null {
        if (this.shutDown || this.portEnded) return ['end', 'posted after the end'];
        return (
            this.checkPhase(message) ??
            this.checkVersion(message) ??
            this.checkShape(message) ??
            this.checkRequestId(message) ??
            this.checkHandle(message)
        );
    }

    private checkPhase(message: Message): [AuditKind, string] | null {
        const isHello = message.type === 'hello';
        if (this.phase === 'refused') return ['negotiation', 'posted after a refused ready'];
        if (this.phase === 'ready') {
            return isHello ? ['negotiation', 'second hello'] : null;
        }
        return isHello && this.phase === 'new' ? null : ['negotiation', 'posted before ready'];
    }

    private checkVersion(message: Message): [AuditKind, string] | null {
        if (this.phase !== 'ready' || message.api_version === 1) return null;
        return ['version', 'api_version is not the negotiated one'];
    }

    private checkShape(message: Message): [AuditKind, string] | null {
        try {
            assertOutgoingEnvelope(message, { postReady: this.phase === 'ready' });
        } catch (error) {
            return ['shape', error instanceof Error ? error.message : 'unreadable'];
        }
        return null;
    }

    private checkRequestId(message: Message): [AuditKind, string] | null {
        if (!this.outstanding.has(message.request_id as string)) return null;
        return ['request-id', 'the id is still outstanding'];
    }

    private checkHandle(message: Message): [AuditKind, string] | null {
        const [kind, value] = this.handleUse(message);
        if (kind === null || this.handles[kind].get(value) === true) return null;
        return ['handle', `${kind} handle is unknown or ended`];
    }

    private handleUse(message: Message): [HandleKind | null, string] {
        switch (message.type) {
            case 'stop_scan':
                return ['scan', message.scan_handle as string];
            case 'connect':
                return message.device_handle === undefined
                    ? [null, '']
                    : ['device', message.device_handle as string];
            case 'disconnect':
            case 'send':
                return ['connection', message.connection_handle as string];
            default:
                return [null, ''];
        }
    }

    private track(message: Message): void {
        if (message.type === 'hello' && this.phase === 'new') {
            this.phase = 'hello';
            this.helloId = isId(message.request_id) ? message.request_id : null;
        }
        if (isId(message.request_id)) this.outstanding.add(message.request_id);
        if (message.type === 'shutdown') this.shutDown = true;
    }

    private negotiate(event: Message): void {
        if (event.type === 'ready') {
            this.phase = usableReady(event, this.helloId) ? 'ready' : 'refused';
        } else if (event.type === 'error' && event.request_id === this.helloId) {
            this.phase = 'refused';
        }
        if (isId(event.request_id)) this.outstanding.delete(event.request_id);
    }

    private apply(event: Message): void {
        if (!this.validEvent(event)) return;
        if (isId(event.request_id)) this.outstanding.delete(event.request_id);
        this.applyHandles(event);
    }

    private validEvent(event: Message): boolean {
        switch (event.type) {
            case 'device_found':
                return isHandle(event.scan_handle) && isHandle(event.device_handle);
            case 'scan_state':
                return (
                    isHandle(event.scan_handle) &&
                    (event.status === 'started' || event.status === 'stopped')
                );
            case 'connected':
            case 'disconnected':
            case 'sent':
            case 'message':
                return isHandle(event.connection_handle);
            case 'shutdown_complete':
                return isId(event.request_id);
            case 'error':
                return (
                    ERROR_CODES.has(event.code as string) &&
                    (event.recoverability === 'retryable' || event.recoverability === 'fatal') &&
                    typeof event.stage === 'string' &&
                    STAGE.test(event.stage)
                );
            default:
                return false;
        }
    }

    private applyHandles(event: Message): void {
        const { type } = event;
        if (type === 'device_found') this.issue('device', event.device_handle as string);
        if (type === 'connected') this.issue('connection', event.connection_handle as string);
        if (type === 'disconnected') {
            this.handles.connection.set(event.connection_handle as string, false);
        }
        if (type === 'scan_state') {
            this.handles.scan.set(event.scan_handle as string, event.status === 'started');
        }
    }
}

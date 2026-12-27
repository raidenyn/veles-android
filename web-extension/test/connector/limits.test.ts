import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
    BRIDGE_ADVERTISEMENT_MAX_BYTES,
    BRIDGE_DEVICE_FOUND_PER_SCAN_MAX,
    BRIDGE_DEVICE_FOUND_RATE_MAX,
    BRIDGE_DISCOVERED_DEVICES_MAX,
    BRIDGE_ERROR_STAGE_MAX_BYTES,
    BRIDGE_OPEN_CONNECTIONS_MAX,
    BRIDGE_OPEN_SCANS_MAX,
    BRIDGE_OUTPUT_QUEUE_BYTES_MAX,
    BRIDGE_OUTPUT_QUEUE_MESSAGES_MAX,
    BRIDGE_OUTSTANDING_REQUESTS_MAX,
    BRIDGE_PLATFORM_HINT_MAX_BYTES,
    BRIDGE_RECORD_MAX_BYTES,
    BRIDGE_REQUEST_TIMEOUT_SECONDS,
    BRIDGE_SCAN_MAX_SECONDS,
    BRIDGE_SEND_STORAGE_BYTES_GLOBAL,
    BRIDGE_SEND_STORAGE_BYTES_PER_LINK,
    BRIDGE_SEND_STORAGE_RECORDS_GLOBAL,
    BRIDGE_SEND_STORAGE_RECORDS_PER_LINK,
    CONNECTOR_CONNECTION_TOMBSTONE_MAX,
    CONNECTOR_DIAGNOSTICS_MAX,
    CONNECTOR_DISCOVERED_DEVICES_MAX,
    CONNECTOR_SCAN_TOMBSTONE_MAX,
    CONNECTOR_SEND_BYTES_GLOBAL,
    CONNECTOR_SEND_BYTES_PER_CONNECTION,
    CONNECTOR_SEND_RECORDS_GLOBAL,
    CONNECTOR_SEND_RECORDS_PER_CONNECTION,
    DISCONNECT_CLEANUP_MAX_MS,
    PROTOCOL_LIMITS,
    RECORD_MAX_BYTES,
} from '../../src/connector/limits';
import {
    MAX_AMOUNT_SCALE,
    MAX_CODE_BYTES,
    MAX_EVENTS,
    MAX_LIFETIME_SECONDS,
    MAX_MERCHANT_BYTES,
} from '../../src/delivery/event-bounds';
import { CLIENT_TIMEOUT_MS } from '../../src/pairing/client-machine';
import { IDENTITY_LABEL_MAX_BYTES, MAX_CONTEXT_BYTES } from '../../src/pairing/enrollment';
import { PAIRING_FRAME_MAX_BYTES } from '../../src/pairing/frames';
import { PRE_AUTH_MAX_FRAME } from '../../src/session/frames';
import { HEARTBEAT_MIN_INTERVAL_MS, IDLE_TIMEOUT_MS, SEQUENCE_MAX } from '../../src/session/limits';
import {
    APP_ERROR_MAX_REASON,
    ENROLL_BODY_MAX_BYTES,
    RECORD_MAX_CIPHERTEXT_BYTES,
} from '../../src/session/record';
import { PENDING_EXPIRY_MS } from '../../src/trust/repository';

interface LimitsDocument {
    limits: { name: string; value: number | string }[];
}

const document = JSON.parse(
    readFileSync(new URL('../../../protocol/v1/limits.json', import.meta.url), 'utf8'),
) as LimitsDocument;
const authoritative = new Map(document.limits.map((entry) => [entry.name, entry.value]));

describe('limits — protocol/v1/limits.json conformance', () => {
    it('keeps every Task 3 bridge ceiling byte-for-byte equal to the contract', () => {
        const mirrors: Record<string, number> = {
            bridge_outstanding_requests_max: BRIDGE_OUTSTANDING_REQUESTS_MAX,
            bridge_open_scans_max: BRIDGE_OPEN_SCANS_MAX,
            bridge_open_connections_max: BRIDGE_OPEN_CONNECTIONS_MAX,
            bridge_request_timeout_seconds: BRIDGE_REQUEST_TIMEOUT_SECONDS,
            bridge_scan_max_seconds: BRIDGE_SCAN_MAX_SECONDS,
            bridge_device_found_rate_max: BRIDGE_DEVICE_FOUND_RATE_MAX,
            bridge_device_found_per_scan_max: BRIDGE_DEVICE_FOUND_PER_SCAN_MAX,
            bridge_discovered_devices_max: BRIDGE_DISCOVERED_DEVICES_MAX,
            bridge_output_queue_messages_max: BRIDGE_OUTPUT_QUEUE_MESSAGES_MAX,
            bridge_output_queue_bytes_max: BRIDGE_OUTPUT_QUEUE_BYTES_MAX,
            bridge_send_storage_records_per_link: BRIDGE_SEND_STORAGE_RECORDS_PER_LINK,
            bridge_send_storage_bytes_per_link: BRIDGE_SEND_STORAGE_BYTES_PER_LINK,
            bridge_send_storage_records_global: BRIDGE_SEND_STORAGE_RECORDS_GLOBAL,
            bridge_send_storage_bytes_global: BRIDGE_SEND_STORAGE_BYTES_GLOBAL,
            bridge_platform_hint_max_bytes: BRIDGE_PLATFORM_HINT_MAX_BYTES,
            bridge_advertisement_max_bytes: BRIDGE_ADVERTISEMENT_MAX_BYTES,
            bridge_error_stage_max_bytes: BRIDGE_ERROR_STAGE_MAX_BYTES,
            bridge_record_max_bytes: BRIDGE_RECORD_MAX_BYTES,
            record_max_bytes: RECORD_MAX_BYTES,
        };
        for (const [name, mirror] of Object.entries(mirrors)) {
            expect(authoritative.get(name), name).toBe(mirror);
        }
    });

    it('exposes the full host-facing object and keeps the connector queue no wider than the host', () => {
        expect(PROTOCOL_LIMITS.bridge_outstanding_requests_max).toBe(64);
        expect(PROTOCOL_LIMITS.bridge_scan_max_seconds).toBe(300);
        expect(PROTOCOL_LIMITS.bridge_request_timeout_seconds).toBe(30);

        expect(CONNECTOR_SEND_RECORDS_PER_CONNECTION).toBeLessThanOrEqual(
            BRIDGE_SEND_STORAGE_RECORDS_PER_LINK,
        );
        expect(CONNECTOR_SEND_BYTES_PER_CONNECTION).toBeLessThanOrEqual(
            BRIDGE_SEND_STORAGE_BYTES_PER_LINK,
        );
        expect(CONNECTOR_SEND_RECORDS_GLOBAL).toBeLessThanOrEqual(
            BRIDGE_SEND_STORAGE_RECORDS_GLOBAL,
        );
        expect(CONNECTOR_SEND_BYTES_GLOBAL).toBeLessThanOrEqual(BRIDGE_SEND_STORAGE_BYTES_GLOBAL);
        expect(CONNECTOR_DISCOVERED_DEVICES_MAX).toBeLessThanOrEqual(BRIDGE_DISCOVERED_DEVICES_MAX);
    });

    it('keeps the scan lifetime distinct from the 30-second request timeout', () => {
        expect(BRIDGE_SCAN_MAX_SECONDS).toBe(300);
        expect(BRIDGE_REQUEST_TIMEOUT_SECONDS).toBe(30);
        expect(BRIDGE_SCAN_MAX_SECONDS).not.toBe(BRIDGE_REQUEST_TIMEOUT_SECONDS);
    });

    it('bounds connector-owned tombstones and diagnostics', () => {
        expect(CONNECTOR_SCAN_TOMBSTONE_MAX).toBeGreaterThan(0);
        expect(CONNECTOR_CONNECTION_TOMBSTONE_MAX).toBeGreaterThan(0);
        expect(CONNECTOR_DIAGNOSTICS_MAX).toBeGreaterThan(0);
    });
});

/** The limits that the extension enforces, in the unit of `limits.json`. */
const ENFORCED: Record<string, number | string> = {
    pending_record_expiry_seconds: PENDING_EXPIRY_MS / 1_000,
    pairing_request_inactivity_timeout_seconds: CLIENT_TIMEOUT_MS / 1_000,
    reconnect_idle_timeout_seconds: IDLE_TIMEOUT_MS / 1_000,
    heartbeat_min_interval_seconds: HEARTBEAT_MIN_INTERVAL_MS / 1_000,
    otp_events_global: MAX_EVENTS,
    otp_max_lifetime_seconds: MAX_LIFETIME_SECONDS,
    record_max_bytes: RECORD_MAX_BYTES,
    record_ciphertext_max_bytes: RECORD_MAX_CIPHERTEXT_BYTES,
    sequence_max: SEQUENCE_MAX.toString(),
    disconnect_cleanup_max_seconds: DISCONNECT_CLEANUP_MAX_MS / 1_000,
    frame_total_max_bytes: PRE_AUTH_MAX_FRAME,
    spake_context_max_bytes: MAX_CONTEXT_BYTES,
    identity_label_max_bytes: IDENTITY_LABEL_MAX_BYTES,
    otp_code_max_bytes: MAX_CODE_BYTES,
    otp_merchant_max_bytes: MAX_MERCHANT_BYTES,
    otp_amount_scale_max: MAX_AMOUNT_SCALE,
    bridge_record_max_bytes: BRIDGE_RECORD_MAX_BYTES,
    bridge_outstanding_requests_max: BRIDGE_OUTSTANDING_REQUESTS_MAX,
    bridge_open_scans_max: BRIDGE_OPEN_SCANS_MAX,
    bridge_open_connections_max: BRIDGE_OPEN_CONNECTIONS_MAX,
    bridge_request_timeout_seconds: BRIDGE_REQUEST_TIMEOUT_SECONDS,
    bridge_scan_max_seconds: BRIDGE_SCAN_MAX_SECONDS,
    bridge_discovered_devices_max: BRIDGE_DISCOVERED_DEVICES_MAX,
    bridge_output_queue_messages_max: BRIDGE_OUTPUT_QUEUE_MESSAGES_MAX,
    bridge_output_queue_bytes_max: BRIDGE_OUTPUT_QUEUE_BYTES_MAX,
    bridge_platform_hint_max_bytes: BRIDGE_PLATFORM_HINT_MAX_BYTES,
    bridge_advertisement_max_bytes: BRIDGE_ADVERTISEMENT_MAX_BYTES,
    bridge_error_stage_max_bytes: BRIDGE_ERROR_STAGE_MAX_BYTES,
    app_error_reason_max_bytes: APP_ERROR_MAX_REASON,
    pending_record_max_bytes: ENROLL_BODY_MAX_BYTES,
    pending_record_body_max_bytes: ENROLL_BODY_MAX_BYTES,
    bridge_send_storage_records_per_link: BRIDGE_SEND_STORAGE_RECORDS_PER_LINK,
    bridge_send_storage_bytes_per_link: BRIDGE_SEND_STORAGE_BYTES_PER_LINK,
    bridge_send_storage_records_global: BRIDGE_SEND_STORAGE_RECORDS_GLOBAL,
    bridge_send_storage_bytes_global: BRIDGE_SEND_STORAGE_BYTES_GLOBAL,
};

/** The limits that another component enforces. */
const ELSEWHERE: Record<'phone' | 'host', readonly string[]> = {
    phone: [
        'pairing_window_seconds',
        'pairing_attempts_per_pairing_id',
        'pairing_rolling_attempts_interval_seconds',
        'pairing_rolling_attempts_max',
        'spake_operations_in_flight',
        'fresh_pa_per_connection',
        'fresh_pa_rolling_interval_seconds',
        'fresh_pa_rolling_max',
        'pairing_malformed_connections_rolling_max',
        'pairing_malformed_rolling_interval_seconds',
        'pairing_request_rolling_max',
        'pairing_request_rolling_interval_seconds',
        'push_ack_timeout_seconds',
        'push_max_retransmits',
        'gatt_max_clients',
        'gatt_mtu_min',
        'gatt_mtu_max',
        'fragment_payload_bytes_at_min_mtu',
        'gatt_attribute_value_max_bytes',
        'fragment_payload_bytes_at_attribute_max',
        'fragment_index_max',
        'fragment_transaction_count_max_per_peer',
        'reassembly_incomplete_max_per_peer',
        'reassembly_bytes_max_per_peer',
        'reassembly_incomplete_max_global',
        'reassembly_bytes_max_global',
        'deliver_queue_messages_max_per_peer',
        'deliver_queue_bytes_max_per_peer',
        'deliver_queue_messages_max_global',
        'deliver_queue_bytes_max_global',
        'fragment_timeout_seconds',
        'pull_outstanding_max',
        'push_outstanding_max',
        'fragment_transaction_id_min',
    ],
    host: [
        'bridge_message_max_bytes',
        'bridge_device_found_rate_max',
        'bridge_device_found_per_scan_max',
        'bridge_input_frame_queue_max',
        'bridge_input_frame_queue_bytes_max',
        'bridge_data_events_max',
        'bridge_data_events_bytes_max',
        'bridge_data_events_per_link_max',
        'bridge_data_events_bytes_per_link_max',
        'bridge_gate_staged_data_events_max',
        'bridge_gate_staged_data_bytes_max',
        'bridge_deferred_controls_max',
        'bridge_controls_per_scan_max',
        'bridge_controls_per_link_max',
        'bridge_send_completions_per_link_max',
        'bridge_discovery_staging_max',
    ],
};

describe('limits — every protocol limit', () => {
    it('every protocol limit is enforced here or owned elsewhere', () => {
        const named = [...Object.keys(ENFORCED), ...ELSEWHERE.phone, ...ELSEWHERE.host];

        expect([...named].sort()).toEqual([...authoritative.keys()].sort());
        for (const [name, value] of Object.entries(ENFORCED)) {
            expect(value, name).toBe(authoritative.get(name));
        }
        // The pairing frames have the same total as the pre-auth frames.
        expect(PAIRING_FRAME_MAX_BYTES).toBe(authoritative.get('frame_total_max_bytes'));
    });
});

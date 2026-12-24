// The field bounds of one OTP event (OTP2-REC-030), shared by the wire decoder and the stored
// history. This module imports nothing, so the service worker can use it without the session code.

export const MAX_LIFETIME_SECONDS = 600;
export const MAX_CODE_BYTES = 16;
export const MAX_MERCHANT_BYTES = 64;
export const MAX_AMOUNT_SCALE = 8;
export const MAX_EVENTS = 5;
export const CURRENCY = /^[A-Z]{3}$/;

export function hasControlCharacter(text: string): boolean {
    return Array.from(text).some(
        (char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f,
    );
}

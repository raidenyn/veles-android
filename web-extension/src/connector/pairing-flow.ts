/** The steps of pairing on the connector page (design D5). It holds no secret. */

export type PairingView =
    | { step: 'closed' }
    | { step: 'choose' }
    | { step: 'code'; device: string; invalid: boolean }
    | { step: 'running'; device: string }
    | { step: 'paired'; label: string; fingerprint: string }
    | { step: 'failed' };

const CODE = /^[0-9]{6}$/;

export class PairingFlow {
    private current: PairingView = { step: 'closed' };
    private handle: string | null = null;

    get view(): PairingView {
        return this.current;
    }

    /** The chosen device; null before the choice. */
    get deviceHandle(): string | null {
        return this.handle;
    }

    get open(): boolean {
        return this.current.step !== 'closed';
    }

    /** True while the user chooses, types or waits, so no other Bluetooth action starts. */
    get busy(): boolean {
        return ['choose', 'code', 'running'].includes(this.current.step);
    }

    start(): void {
        if (this.current.step === 'running') return;
        this.current = { step: 'choose' };
        this.handle = null;
    }

    choose(handle: string, label: string): void {
        if (this.current.step !== 'choose' && this.current.step !== 'code') return;
        this.handle = handle;
        this.current = { step: 'code', device: label, invalid: false };
    }

    /** True for exactly six ASCII digits in step `code`; else marks the entry invalid. */
    accept(code: string): boolean {
        if (this.current.step !== 'code') return false;
        const { device } = this.current;
        if (!CODE.test(code)) {
            this.current = { step: 'code', device, invalid: true };
            return false;
        }
        this.current = { step: 'running', device };
        return true;
    }

    paired(label: string, fingerprint: string): void {
        if (this.current.step !== 'running') return;
        this.current = { step: 'paired', label, fingerprint };
    }

    fail(): void {
        if (this.current.step === 'running') this.current = { step: 'failed' };
    }

    close(): void {
        this.current = { step: 'closed' };
        this.handle = null;
    }
}

// Hostile input from a fixed seed, mirroring the Kotlin `SeededInput`: the same functions, end line
// and failure text.

/** `VELES_CAMPAIGN_RUNS` multiplies every campaign, for the long run that the Gate C matrix cites. */
export const CAMPAIGN_TIMES = Number(process.env.VELES_CAMPAIGN_RUNS) || 1;

export const CAMPAIGN_TIMEOUT_MS = 30_000 * CAMPAIGN_TIMES;

const CHANGES = 6;
const UINT32_SPAN = 4_294_967_296;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** mulberry32: small, seeded and the same on every machine. */
function mulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), state | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_SPAN;
    };
}

function joined(first: Uint8Array, second: Uint8Array): Uint8Array {
    const result = new Uint8Array(first.length + second.length);
    result.set(first);
    result.set(second, first.length);
    return result;
}

function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
    return first.length === second.length && first.every((byte, index) => byte === second[index]);
}

function parsed(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

/** Every object and array inside a JSON value, the value itself included. */
function containers(value: unknown, found: Record<string, unknown>[] = []) {
    if (typeof value !== 'object' || value === null) return found;
    found.push(value as Record<string, unknown>);
    for (const child of Object.values(value)) containers(child, found);
    return found;
}

export class SeededInput {
    readonly #random: () => number;

    /** The last input made, which a failure prints. */
    last: Uint8Array = new Uint8Array(0);

    constructor(seed: number) {
        this.#random = mulberry32(seed);
    }

    int(bound: number): number {
        return Math.floor(this.#random() * bound);
    }

    bytes(max: number): Uint8Array {
        return this.#keep(this.#raw(this.int(max + 1)));
    }

    /** `valid` with one change; the result always differs from it. */
    mutate(valid: Uint8Array): Uint8Array {
        let changed = this.#change(valid);
        while (sameBytes(changed, valid)) changed = this.#change(valid);
        return this.#keep(changed);
    }

    /** A JSON value with one change, in its text or in one of its fields. */
    value(valid: unknown): unknown {
        const text = JSON.stringify(valid);
        let changed = this.#changeValue(text);
        while (JSON.stringify(changed) === text) changed = this.#changeValue(text);
        this.#keep(encoder.encode(JSON.stringify(changed) ?? ''));
        return changed;
    }

    #changeValue(text: string): unknown {
        if (this.int(2) === 0) {
            return parsed(decoder.decode(this.mutate(encoder.encode(text))));
        }
        const copy: unknown = JSON.parse(text);
        const found = containers(copy);
        if (found.length === 0) return this.#hostileField();
        const target = found[this.int(found.length)] as Record<string, unknown>;
        const keys = Object.keys(target);
        const key = keys.length === 0 || this.int(8) === 0 ? 'extra' : keys[this.int(keys.length)];
        if (this.int(6) === 0) Reflect.deleteProperty(target, key as string);
        else target[key as string] = this.#hostileField();
        return copy;
    }

    #hostileField(): unknown {
        const fields: unknown[] = [
            null,
            true,
            0,
            -1,
            1.5,
            2 ** 53,
            '',
            '\u0000',
            'x'.repeat(5_000),
            btoa(String.fromCharCode(...this.#raw(this.int(64)))),
            {},
            [],
            Array.from({ length: 300 }, () => 0),
        ];
        return fields[this.int(fields.length)];
    }

    #keep(input: Uint8Array): Uint8Array {
        this.last = input;
        return input;
    }

    #raw(size: number): Uint8Array {
        return Uint8Array.from({ length: size }, () => this.int(256));
    }

    #change(valid: Uint8Array): Uint8Array {
        if (valid.length === 0) return this.#raw(1 + this.int(8));
        const at = this.int(valid.length);
        switch (this.int(CHANGES)) {
            case 0:
                return this.#flipBit(valid, at);
            case 1:
                return valid.slice(0, at);
            case 2:
                return joined(valid, this.#raw(1 + this.int(8)));
            case 3:
                return joined(valid, valid.slice(at));
            case 4:
                return this.#changeField(valid, at);
            default:
                return joined(valid.slice(at), valid.slice(0, at));
        }
    }

    #flipBit(valid: Uint8Array, at: number): Uint8Array {
        const changed = valid.slice();
        changed[at] = (changed[at] as number) ^ (1 << this.int(8));
        return changed;
    }

    /** A length or counter field: two bytes get a random or an extreme value. */
    #changeField(valid: Uint8Array, at: number): Uint8Array {
        const choice = this.int(3);
        const field = choice === 2 ? this.#raw(2) : new Uint8Array(2).fill(choice === 0 ? 0 : 255);
        const changed = valid.slice();
        const offset = Math.min(at, Math.max(changed.length - 2, 0));
        changed.set(field.subarray(0, Math.min(2, changed.length)), offset);
        return changed;
    }
}

export function campaignFailure(
    name: string,
    seed: number,
    run: number,
    input: Uint8Array,
): string {
    const hex = Array.from(input, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `campaign ${name} seed=${seed} run=${run} input=${hex}`;
}

/**
 * Runs `body` a fixed number of times on the input of `seed`. A failure names the campaign, the
 * seed, the run and the last input; the input is made here, so it shows no user data.
 */
export async function campaign(
    name: string,
    seed: number,
    runs: number,
    body: (input: SeededInput, run: number) => unknown,
): Promise<void> {
    const input = new SeededInput(seed);
    const executed = runs * CAMPAIGN_TIMES;
    for (let run = 0; run < executed; run += 1) {
        try {
            await body(input, run);
        } catch (cause) {
            throw new Error(campaignFailure(name, seed, run, input.last), { cause });
        }
    }
    process.stdout.write(`campaign ${name} seed=${seed} runs=${executed}\n`);
}

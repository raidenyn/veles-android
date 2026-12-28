// Made-up codes for one run. Each is told to the run as a secret before it is used.

export interface Code {
    digits: string;
    merchant: string;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export class Codes {
    private readonly made = new Map<string, Code>();
    private readonly used = new Set<string>();
    private readonly random: () => number;
    private readonly secret: (text: string) => void;

    constructor(random: () => number, secret: (text: string) => void) {
        this.random = random;
        this.secret = secret;
    }

    make(name: string): Code {
        const pick = (count: number) => Math.floor(this.random() * count);
        let digits = '';
        do {
            digits = String(pick(1_000_000)).padStart(6, '0');
        } while (this.used.has(digits));
        this.used.add(digits);
        const merchant = `DEVC${Array.from({ length: 6 }, () => LETTERS[pick(26)]).join('')}`;
        this.secret(digits);
        this.secret(merchant);
        const code = { digits, merchant };
        this.made.set(name, code);
        return code;
    }

    get(name: string): Code {
        const code = this.made.get(name);
        if (!code) throw new Error(`no code "${name}"`);
        return code;
    }
}

export function shows(listText: string, code: Code): boolean {
    const [head, tail] = [code.digits.slice(0, 3), code.digits.slice(3)];
    return new RegExp(`(?<!\\d)${head} ?${tail}(?!\\d)`).test(listText);
}

// Finds values that belong to one person or home. It names the place and the kind, never the value.

const KINDS: [string, RegExp][] = [
    ['home path', /(?:\/(?:home|Users)\/|[A-Za-z]:\\+Users\\+)(?!<)[A-Za-z][\w.-]*/],
    ['IPv4 address', /(?<![\d.])(?!127\.0\.0\.1)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/],
    ['Bluetooth address', /(?<![\w:])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}(?![\w:])/i],
    ['extension id', /(?<![a-z])[a-p]{32}(?![a-z])/],
    ['serial', /['"](?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8}['"]/],
    ['code', /(?<![\w.#-])(?<!timeout"?: ?)\d{6}(?![\w.-])/],
];

/** The addresses that are reserved for examples. */
const DOCUMENTATION = /(?<![\d.])192\.0\.2\.\d{1,3}(?![\d.])/g;

/** A test file holds made-up codes and example addresses; everything else counts there too. */
export function privateData(name: string, text: string): string[] {
    const test = name.endsWith('.test.ts');
    const kinds = test ? KINDS.filter(([kind]) => kind !== 'code') : KINDS;
    return (test ? text.replace(DOCUMENTATION, '') : text)
        .split('\n')
        .flatMap((line, index) =>
            kinds
                .filter(([, pattern]) => pattern.test(line))
                .map(([kind]) => `${name}:${index + 1}: ${kind}`),
        );
}

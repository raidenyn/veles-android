// Finds values that belong to one person or home. It names the place and the kind, never the value.

const KINDS: [string, RegExp][] = [
    ['home path', /(?:\/(?:home|Users)\/|[A-Za-z]:\\+Users\\+)(?!<)[A-Za-z][\w.-]*/],
    ['IPv4 address', /(?<![\d.])(?!127\.0\.0\.1)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/],
    ['Bluetooth address', /(?<![\w:])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}(?![\w:])/i],
    ['extension id', /(?<![a-z])[a-p]{32}(?![a-z])/],
    ['serial', /['"](?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8}['"]/],
    ['code', /(?<![\w.#-])(?<!timeout"?: ?)\d{6}(?![\w.-])/],
];

export function privateData(name: string, text: string): string[] {
    return text
        .split('\n')
        .flatMap((line, index) =>
            KINDS.filter(([, pattern]) => pattern.test(line)).map(
                ([kind]) => `${name}:${index + 1}: ${kind}`,
            ),
        );
}

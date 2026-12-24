import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HTML = readFileSync(join(__dirname, '..', '..', 'connector.html'), 'utf8');
const CSS = /<style>([\s\S]*?)<\/style>/.exec(HTML)?.[1] ?? '';

function variables(block: string): Map<string, string> {
    return new Map(
        [...block.matchAll(/--veles-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]),
    );
}

const [light = '', dark = ''] = CSS.split('@media (prefers-color-scheme: dark)');
const SCHEMES = {
    light: variables(light),
    dark: variables(dark.slice(0, dark.indexOf('* {'))),
};

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((at) => {
        const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

/** The text and background variables that the page uses together. */
const TEXT_PAIRS = [
    ['text', 'bg'],
    ['text', 'surface'],
    ['muted', 'surface'],
    ['muted', 'bg'],
    ['accent-strong', 'surface'],
    ['accent-strong', 'bg'],
    ['on-accent', 'accent'],
    ['on-accent', 'accent-strong'],
    ['error', 'surface'],
];

function rule(selector: string): string {
    const at = CSS.indexOf(`${selector} {`);
    return at < 0 ? '' : CSS.slice(at, CSS.indexOf('}', at));
}

describe('connector page style', () => {
    it.each(Object.entries(SCHEMES))('has readable text in the %s scheme', (_name, colors) => {
        const color = (name: string): string => {
            const value = colors.get(name);
            if (value === undefined) throw new Error(`no --veles-${name}`);
            return value;
        };
        for (const [text, background] of TEXT_PAIRS) {
            expect(
                contrast(color(text), color(background)),
                `${text} on ${background}`,
            ).toBeGreaterThanOrEqual(4.5);
        }
        for (const background of ['bg', 'surface']) {
            expect(
                contrast(color('gold'), color(background)),
                `focus on ${background}`,
            ).toBeGreaterThanOrEqual(3);
        }
    });

    it('has targets of at least 44 px', () => {
        expect(rule('button,\n            input,\n            summary')).toContain(
            'min-height: 2.75rem',
        );
        expect(rule('button')).toContain('min-width: 2.75rem');
    });

    it('keeps borders and focus visible in forced colours', () => {
        const forced = CSS.slice(CSS.indexOf('@media (forced-colors: active)'));
        expect(forced).toContain('border: 1px solid CanvasText');
        expect(forced).toContain('outline: 3px solid Highlight');
        // The first item of a list has no top border of its own, so forced colours name it.
        expect(forced).toMatch(/li:first-child,[^{}]*\{\s*border: 1px solid CanvasText/);
    });

    it('keeps the code selectable in a large monospace font', () => {
        expect(rule('.code')).toContain('font-size: 1.5rem');
        expect(rule('.code')).toContain('monospace');
        expect(CSS).not.toContain('user-select: none');
    });
});

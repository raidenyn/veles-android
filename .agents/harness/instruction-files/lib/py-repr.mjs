// Generated from modules/instruction-files/src/instruction-files/lib/py-repr.mts by scripts/build.mts. Do not edit.
// Python's `%r` for strings (design D7), copied from `scripts/skills/pyformat.mts` because the
// shipped tool cannot import `scripts/`: the quote choice, the `\\ \n \r \t` escapes, and every
// non-printable character as `\xNN`, `\uNNNN` or `\UNNNNNNNN`, so a ported veles message matches.

// Python's str.isprintable() rejects every code point in these general categories but the space.
const NON_PRINTABLE = /[\p{C}\p{Z}]/u;

const SIMPLE_ESCAPES = {
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
};

function hex(value, width) {
  return value.toString(16).padStart(width, '0');
}

function escapeCodePoint(char) {
  const codePoint = char.codePointAt(0);
  if (codePoint < 0x100) return `\\x${hex(codePoint, 2)}`;
  if (codePoint < 0x10000) return `\\u${hex(codePoint, 4)}`;
  return `\\U${hex(codePoint, 8)}`;
}

function escapeChar(char, quote) {
  const simple = SIMPLE_ESCAPES[char];
  if (simple !== undefined) return simple;
  if (char === quote) return `\\${char}`;
  if (char !== ' ' && NON_PRINTABLE.test(char)) return escapeCodePoint(char);
  return char;
}

/** Python repr() of a string: `'` unless the string holds one and no `"`, then the escapes. */
export function pyRepr(value) {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = quote;
  for (const char of value) out += escapeChar(char, quote);
  return out + quote;
}

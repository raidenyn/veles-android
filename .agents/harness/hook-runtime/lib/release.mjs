// Generated from modules/hook-runtime/src/hook-runtime/lib/release.mts by scripts/build.mts. Do not edit.
// Release versions shared by the Claude Code plugin records and the OpenCode skill cache (design D5).
// A release is a plain major.minor.patch with an optional suffix, and nothing else.

export const RELEASE = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;
export const MAX_RELEASE_LENGTH = 64;

const isRelease = (value) => typeof value === 'string' && value.length <= MAX_RELEASE_LENGTH && RELEASE.test(value);

/** The one release version the entries agree on, else undefined. */
export function singleRelease(versions) {
  const [first] = versions;
  if (!isRelease(first)) return undefined;
  return versions.every((v) => v === first) ? first : undefined;
}

// A release splits into its numeric core and the suffix the first `-` or `+` starts.
const withoutZeros = (component) => component.replace(/^0+(?=\d)/, '');
const core = (release) => release.split(/[-+]/, 1)[0].split('.').map(withoutZeros);
const suffix = (release) => release.slice(release.split(/[-+]/, 1)[0].length);

// Positive when `a` is the larger number. Digit strings are compared as text, never as a Number, so a
// component past 2**53 keeps every digit; dropping leading zeros makes the longer string the larger.
function compareDigits(a, b) {
  if (a.length !== b.length) return a.length - b.length;
  return a === b ? 0 : a < b ? -1 : 1;
}

// Positive when `candidate` is newer: numeric major.minor.patch first, then no suffix before a
// suffix, then the suffix text.
function newer(candidate, best) {
  const a = core(candidate);
  const b = core(best);
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    const difference = compareDigits(a[i], b[i]);
    if (difference !== 0) return difference;
  }
  const as = suffix(candidate);
  const bs = suffix(best);
  if (as === bs) return 0;
  if (as === '') return 1;
  if (bs === '') return -1;
  return as < bs ? -1 : 1;
}

/** The highest release among the entries, ignoring every entry that is not a release. */
export function newestRelease(versions) {
  let best;
  for (const version of versions) {
    if (!isRelease(version)) continue;
    if (best === undefined || newer(version, best) > 0) best = version;
  }
  return best;
}

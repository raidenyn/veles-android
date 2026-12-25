// Generated from modules/verify-gate/src/verify-gate/lib/phases.mts by scripts/build.mts. Do not edit.
// The verify command's phase file (design D2, spec "Phases of a run"). The command appends
// `{"phase","ms","ok","cached"?}` lines to `$VERIFY_PHASES_FILE`; the gate reads them back into one
// `phases` string. The reader is bounded so a runaway command cannot stall the hook, and it never
// throws: invalid lines are simply dropped.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

export const PHASE_MAX_ENTRIES = 32;
export const PHASE_MAX_MS = 86_400_000;
export const PHASE_MAX_BYTES = 1 << 20;

/** The phase names the reader accepts; any other name becomes `other`. */
export const PHASE_NAMES = ['build', 'test', 'lint', 'typecheck', 'other'];

const NAMES = new Set(PHASE_NAMES);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseLine(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value)) return null;
  if (typeof value.ms !== 'number' || !Number.isFinite(value.ms) || value.ms < 0) return null;
  if (typeof value.ok !== 'boolean') return null;
  if ('cached' in value && typeof value.cached !== 'boolean') return null;
  const phase = typeof value.phase === 'string' && NAMES.has(value.phase) ? value.phase : 'other';
  const ms = Math.min(PHASE_MAX_MS, Math.round(value.ms));
  return typeof value.cached === 'boolean'
    ? { phase, ms, ok: value.ok, cached: value.cached }
    : { phase, ms, ok: value.ok };
}

function formatLine(p) {
  const flags = p.cached === undefined ? `${p.ok ? 1 : 0}` : `${p.ok ? 1 : 0}:${p.cached ? 1 : 0}`;
  return `${p.phase}:${p.ms}:${flags}`;
}

// The valid entries of `text` in file order, joined by ',', or undefined when there are none.
export function encodePhases(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const parsed = parseLine(line);
    if (parsed) out.push(formatLine(parsed));
    if (out.length === PHASE_MAX_ENTRIES) break;
  }
  return out.length ? out.join(',') : undefined;
}

/** Several commands' encoded entries as one list, in the given order, cut at the overall limit. */
export function joinPhases(parts) {
  const entries = parts.flatMap((part) => (part ? part.split(',') : []));
  return entries.length ? entries.slice(0, PHASE_MAX_ENTRIES).join(',') : undefined;
}

// At most PHASE_MAX_BYTES of the file; undefined when it cannot be read, is not a regular file
// (opening a FIFO must not wait for a writer), or has no content. Never throws.
export function readPhases(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return undefined;
    const size = Math.min(PHASE_MAX_BYTES, stat.size);
    if (size <= 0) return undefined;
    const buf = Buffer.alloc(size);
    let total = 0;
    while (total < size) {
      const read = readSync(fd, buf, total, size - total, total);
      if (read <= 0) break;
      total += read;
    }
    return encodePhases(buf.subarray(0, total).toString('utf8'));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

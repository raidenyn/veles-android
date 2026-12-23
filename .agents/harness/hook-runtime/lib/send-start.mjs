// Generated from modules/hook-runtime/src/hook-runtime/lib/send-start.mts by scripts/build.mts. Do not edit.
// Starts the detached Claude Code sender after the hook's result was handed to the host (design
// D3a): one process per dispatch that reported something, bounded by the report's deadline. The
// settings address is read here but never written on the command line; the sender reads it again.
import { spawn } from 'node:child_process';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeFolder, readEndpoint } from './telemetry.mjs';
import { liveReports } from './reports.mjs';

// The detached payload is capped at 24 KiB: records are dropped from the end until the serialized
// payload fits (design D3a). A single record over the bound sends nothing rather than an oversized
// argv, which the OS would refuse.
const MAX_PAYLOAD_BYTES = 24 * 1024;

// The sender entry sits next to `claude.mjs`: `lib/send-start.mjs` looks up `../send.mjs`; from
// source the same rule finds `../send.mts`. The extension follows the running module.
function senderPath() {
  const here = fileURLToPath(import.meta.url);
  return join(dirname(here), '..', `send${extname(here)}`);
}

/** The JSON payload with records dropped from the end until it fits, else null. */
function boundedPayload(records, deadlineAt) {
  // Measure each record once; the empty envelope's brackets are replaced by the records' brackets.
  const empty = Buffer.byteLength(JSON.stringify({ records: [], deadlineAt }));
  let total = empty;
  let count = 0;
  for (const record of records) {
    const part = Buffer.byteLength(JSON.stringify(record)) + (count > 0 ? 1 : 0);
    if (total + part > MAX_PAYLOAD_BYTES) break;
    total += part;
    count++;
  }
  if (count === 0) return null;
  return JSON.stringify({ records: records.slice(0, count), deadlineAt });
}

/** Spawns one detached sender when reports remain, their deadline is open and an address is set. */
export function startSender(reports, opts = {}) {
  try {
    if (!reports?.length) return;
    const now = (opts.now ?? Date.now)();
    const live = liveReports(reports, now);
    if (live === null) return;
    const home = opts.home ?? homeFolder();
    if (readEndpoint(home) === null) return;
    const payload = boundedPayload(live.records, live.deadlineAt);
    if (payload === null) return;
    const child = (opts.spawn ?? spawn)(process.execPath, [senderPath(), payload], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {}
}

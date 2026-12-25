// Generated from modules/telemetry/api/lib/telemetry.mts by scripts/build.mts. Do not edit.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const SEND_TIMEOUT_MS = 900;

// The frozen settings location under the home folder; XDG_CONFIG_HOME is not read for this path.
const SETTINGS_DIR = ['.config', 'agent-harness'];
const SETTINGS_NAME = 'telemetry.json';
const SETTINGS_LABEL = `~/${SETTINGS_DIR.join('/')}/${SETTINGS_NAME}`;
const SERVICE_NAME = 'agent-harness';

const errText = (err) => (err instanceof Error ? err.message : String(err));

// A non-blocking check before a read: a FIFO or device at the path would block `readFileSync` forever,
// and the report's deadline cannot interrupt a blocked event loop. A symlink to a regular file counts.
export function isRegularFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function homeFolder(env = process.env) {
  const home = env.HOME;
  if (process.platform !== 'win32' && home) return home;
  return homedir();
}

export function settingsPath(home) {
  return join(home, ...SETTINGS_DIR, SETTINGS_NAME);
}

const couldNotCreate = (path, err) => `could not create ${path}: ${errText(err)}`;

// A conflicting entry is a settings file only when it is a regular file (a symlink to one counts,
// because stat follows links). Anything else in its place, or an entry that vanished meanwhile,
// cannot be the file and is reported.
function existingSettings(path) {
  try {
    if (statSync(path).isFile()) return null;
  } catch (err) {
    return couldNotCreate(path, err);
  }
  return couldNotCreate(path, new Error('not a regular file'));
}

/** Creates the settings file holding `{}` when it is absent; returns a message to print, or null. */
export function ensureTelemetrySettings(home) {
  let path;
  try {
    path = settingsPath(home ?? homeFolder());
  } catch (err) {
    return couldNotCreate(SETTINGS_LABEL, err);
  }
  try {
    mkdirSync(dirname(path), { recursive: true });
  } catch (err) {
    return couldNotCreate(path, err);
  }
  try {
    writeFileSync(path, '{}\n', { flag: 'wx' });
  } catch (err) {
    // Something is already at the path; only a regular file is left untouched without a word.
    if (err.code === 'EEXIST') return existingSettings(path);
    return couldNotCreate(path, err);
  }
  return `created ${path}; set "endpoint" there to send harness events.`;
}

const withoutTrailingSlashes = (text) => text.replace(/\/+$/, '');

/** The settings `endpoint` as a normalized http(s) base URL, else null. */
export function readEndpoint(home) {
  const path = settingsPath(home);
  if (!isRegularFile(path)) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const endpoint = value.endpoint;
  if (typeof endpoint !== 'string') return null;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // The base URL is rebuilt from the origin, which drops credentials: refuse them rather than send
  // an unauthenticated post to a receiver that expected one.
  if (url.username || url.password) return null;
  // The query is kept, a hash is not: the request suffix always lands on the path.
  return `${url.origin}${withoutTrailingSlashes(url.pathname)}${url.search}`;
}

const attr = (key, value) => ({
  key,
  value: typeof value === 'number' ? { intValue: `${Math.trunc(value)}` } : { stringValue: value },
});

/** The record attributes for fields: no undefined, no non-finite number and no unsafe integer (D5). */
const fieldAttributes = (fields) =>
  Object.entries(fields).flatMap(([key, value]) => {
    if (value === undefined) return [];
    if (typeof value === 'number') {
      const n = Math.trunc(value);
      return Number.isSafeInteger(n) ? [attr(key, n)] : [];
    }
    return [attr(key, value)];
  });

// The event time when the runtime gave a usable one, else the send time (design D5).
const recordTimeMs = (event, nowMs) => {
  const timeMs = event.timeMs;
  const usable =
    typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs > 0 && Number.isSafeInteger(Math.trunc(timeMs));
  return usable ? Math.trunc(timeMs) : Math.trunc(nowMs);
};

const logRecordEntry = (event, nowMs) => ({
  timeUnixNano: `${recordTimeMs(event, nowMs)}000000`,
  body: { stringValue: event.name },
  attributes: [
    attr('event.name', event.name),
    { key: 'event.version', value: { intValue: '1' } },
    attr('session.id', event.sessionId),
    attr('agent.id', event.agentId),
    attr('agent.host', event.host),
    ...fieldAttributes(event.fields),
  ],
});

/** The OTLP/HTTP JSON payload for several harness events: one resource and one scope (design D5). */
export function logRecords(events, nowMs) {
  return {
    resourceLogs: [
      {
        resource: { attributes: [attr('service.name', SERVICE_NAME)] },
        scopeLogs: [
          {
            scope: { name: SERVICE_NAME },
            logRecords: events.map((event) => logRecordEntry(event, nowMs)),
          },
        ],
      },
    ],
  };
}

/** The OTLP/HTTP JSON payload for one harness event (design D3). */
export function logRecord(event, nowMs) {
  return logRecords([event], nowMs);
}

/** Posts records to `<endpoint>/v1/logs` and swallows every failure, including a slow receiver. */
export async function postRecords(endpoint, events, send, timeoutMs = SEND_TIMEOUT_MS) {
  try {
    // Resolved per call, never captured at module load: tests replace the global fetch.
    const post = send ?? globalThis.fetch;
    const target = new URL(endpoint);
    target.pathname = `${withoutTrailingSlashes(target.pathname)}/v1/logs`;
    target.hash = '';
    await post(target.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(logRecords(events, Date.now())),
      redirect: 'error',
      signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
    });
  } catch {}
}

/** Posts one record to `<endpoint>/v1/logs` and swallows every failure, including a slow receiver. */
export async function postEvent(endpoint, event, send, timeoutMs = SEND_TIMEOUT_MS) {
  await postRecords(endpoint, [event], send, timeoutMs);
}

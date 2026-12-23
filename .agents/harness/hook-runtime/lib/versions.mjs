// Generated from modules/hook-runtime/src/hook-runtime/lib/versions.mts by scripts/build.mts. Do not edit.
// The `harness.versions` fields and the session-start report (design D5, D6). Nothing here throws:
// a field whose source cannot be read is left out and the record is still sent.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, resolve, sep, win32 } from 'node:path';
import { readHarnessConfig } from './config.mjs';
import { readLock } from './install.mjs';
import { homeFolder, isRegularFile, postEvent, readEndpoint, SEND_TIMEOUT_MS } from './telemetry.mjs';
import { claudeSkillRelease } from './claude-release.mjs';
import { opencodeSkillRelease } from './opencode-release.mjs';
import { sendBudgetMs } from './send-budget.mjs';

export const BUILD_FILES_PROBLEM =
  '"hook-runtime.buildFiles" must be a non-empty array of relative paths inside the repository';

const TOOL = 'hook-runtime';
const BUILD_FILES_KEY = 'buildFiles';
const HASH_LENGTH = 12;
const HARNESS_CONFIG = ['.agents', 'harness.json'];
const HARNESS_LOCK = ['.agents', 'harness', 'lock.json'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const sha = (data) => createHash('sha256').update(data).digest('hex');
const short = (data) => sha(data).slice(0, HASH_LENGTH);

function isRepoRelative(value) {
  if (typeof value !== 'string' || value === '') return false;
  if (value.includes('\0')) return false;
  if (isAbsolute(value) || win32.isAbsolute(value)) return false;
  const rel = posix.normalize(value);
  return rel !== '.' && rel !== '..' && !rel.startsWith('../');
}

/** The message for a value that is not a non-empty list of repository-relative paths, else null. */
export function buildFilesProblem(value) {
  if (!Array.isArray(value) || value.length === 0) return BUILD_FILES_PROBLEM;
  return value.every(isRepoRelative) ? null : BUILD_FILES_PROBLEM;
}

function toolsField(repoRoot) {
  // The shared lock reader follows a FIFO or device into a blocking read; only a regular file is one.
  if (!isRegularFile(join(repoRoot, ...HARNESS_LOCK))) return undefined;
  try {
    const tools = readLock(repoRoot).tools;
    const names = Object.keys(tools).sort();
    if (names.length === 0) return undefined;
    const versions = names.map((name) => tools[name]?.version);
    if (!versions.every((version) => typeof version === 'string' && version !== '')) return undefined;
    return names.map((name, i) => `${name}@${versions[i]}`).join(',');
  } catch {
    return undefined;
  }
}

// The raw bytes, never a re-serialization: a reformatted file is not a changed configuration.
function configField(repoRoot) {
  const path = join(repoRoot, ...HARNESS_CONFIG);
  if (!isRegularFile(path)) return undefined;
  try {
    return short(readFileSync(path));
  } catch {
    return undefined;
  }
}

// A listed file that resolves outside the repository would make the hash cover a foreign build, and a
// FIFO or a folder would block or fail the read; only regular files describe a build.
function fileDigestInside(root, rel) {
  const real = realpathSync(resolve(root, rel));
  if (real !== root && !real.startsWith(`${root}${sep}`)) throw new Error(`${rel} resolves outside ${root}`);
  if (!statSync(real).isFile()) throw new Error(`${rel} is not a regular file`);
  return sha(readFileSync(real));
}

function buildHash(root, files) {
  const lines = [...new Set(files)].sort().map((rel) => `${rel}\n${fileDigestInside(root, rel)}\n`);
  return short(lines.join(''));
}

function buildFilesValue(repoRoot) {
  const section = readHarnessConfig(repoRoot)[TOOL];
  return isObject(section) ? section[BUILD_FILES_KEY] : undefined;
}

function buildConfigField(repoRoot) {
  const configPath = join(repoRoot, ...HARNESS_CONFIG);
  if (!isRegularFile(configPath)) return undefined;
  try {
    const files = buildFilesValue(repoRoot);
    if (buildFilesProblem(files) !== null) return undefined;
    return buildHash(realpathSync(repoRoot), files);
  } catch {
    return undefined;
  }
}

// The published skills' release as the host records it: Claude Code keeps plugin records, OpenCode a
// skill cache, and a host that keeps no such record says nothing.
function skillRelease(repoRoot, host, env) {
  if (host === 'claude-code') return claudeSkillRelease(repoRoot, env);
  return host === 'opencode' ? opencodeSkillRelease(env) : undefined;
}

/** The fields of the `harness.versions` record; a field whose source cannot be read is undefined. */
export function versionFields(repoRoot, host, env = process.env) {
  return {
    'harness.tools': toolsField(repoRoot),
    'harness.config': configField(repoRoot),
    'harness.skills': skillRelease(repoRoot, host, env),
    'build.config': buildConfigField(repoRoot),
  };
}

/** Posts one `harness.versions` record for a root session start; never rejects (design D2, D6). */
export async function reportSessionStart(report) {
  try {
    // Design D2: no hook waits for this report. Yield one turn before the guards and every file read,
    // so a caller that does not await it (the OpenCode prompt hook) never pays the reporter's I/O.
    // This yield stays on the real timer even when a clock is given.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A given clock drives both the send timer and the readings, so the two cannot drift; `now` is the
    // older seam, and Date.now the production default. All are read per call.
    const clock = report.clock ?? {
      now: report.now ?? Date.now,
      setTimer: setTimeout,
      clearTimer: clearTimeout,
    };
    const now = clock.now;
    const env = report.env ?? process.env;
    const budgetMs = sendBudgetMs(env, SEND_TIMEOUT_MS);
    // One deadline covers preparation as well as transport: `postEvent` bounds its own fetch, but a
    // blocked reader or a send that ignores its signal must not hold the hook past the send budget.
    const startedAt = now();
    let timer;
    const deadline = new Promise((resolve) => {
      timer = clock.setTimer(resolve, budgetMs);
    });
    const work = (async () => {
      if (report.agentId !== 'main' || report.afterCompact) return;
      const endpoint = readEndpoint(homeFolder(env));
      if (endpoint === null) return;
      const fields = versionFields(report.repoRoot, report.host, env);
      // Preparation can outlast the budget: never start a request that would outlive the deadline.
      const remaining = startedAt + budgetMs - now();
      if (remaining <= 0) return;
      await postEvent(
        endpoint,
        { name: 'harness.versions', sessionId: report.sessionId, agentId: report.agentId, host: report.host, fields },
        report.send,
        Math.max(1, remaining),
      );
    })();
    try {
      await Promise.race([work, deadline]);
    } finally {
      clock.clearTimer(timer);
    }
  } catch {}
}

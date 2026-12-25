// Generated from modules/hook-runtime/src/hook-runtime/lib/claude-release.mts by scripts/build.mts. Do not edit.
// The Claude Code plugin records (design D5): one release version for the agentic-development-skills
// plugins that apply to this repository, or undefined when the records are absent, mixed or not a release.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRegularFile } from './telemetry.mjs';
import { singleRelease } from './release.mjs';

export const SKILL_MARKETPLACE = 'agentic-development-skills';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// $CLAUDE_CONFIG_DIR when set, else .claude under the home folder (the host's own rule).
function configDir(env) {
  const configured = env.CLAUDE_CONFIG_DIR;
  if (configured) return configured;
  return join(env.HOME || homedir(), '.claude');
}

// A plugin's records for this repository win; otherwise its records without a project apply. Records
// for another folder say nothing about this one.
function applyingRecords(records, repoRoot) {
  const entries = records.filter(isObject);
  const project = entries.filter((e) => e.projectPath === repoRoot);
  return project.length ? project : entries.filter((e) => e.projectPath === undefined);
}

function applyingVersions(plugins, repoRoot) {
  const versions = [];
  for (const [key, records] of Object.entries(plugins)) {
    if (!key.endsWith(`@${SKILL_MARKETPLACE}`) || !Array.isArray(records)) continue;
    // One entry at a time: a spread would exceed the argument limit on a very large registry and throw.
    for (const record of applyingRecords(records, repoRoot)) versions.push(record.version);
  }
  return versions;
}

/** The one release version the records give this repository, else undefined. Never throws. */
export function claudeSkillRelease(repoRoot, env = process.env) {
  const path = join(configDir(env), 'plugins', 'installed_plugins.json');
  // A FIFO or device at the records path would block the report's read forever.
  if (!isRegularFile(path)) return undefined;
  let value;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  if (!isObject(value) || !isObject(value.plugins)) return undefined;
  return singleRelease(applyingVersions(value.plugins, repoRoot));
}

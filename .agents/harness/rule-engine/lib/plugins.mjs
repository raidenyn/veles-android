// Generated from modules/rule-engine/src/rule-engine/lib/plugins.mts by scripts/build.mts. Do not edit.
// The installed plug-ins (design D2): the tools of `<harnessDir>/lock.json` whose own `tool.json` has
// the `plugin` key, each loaded only when its files equal the lock.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkTool, readLock } from './install.mjs';
import { readRuleText, SHIPPED_DIR } from './rules.mjs';

/** The version of the plug-in contract this engine supports. */
const CONTRACT = 1;
const errText = (error) => (error instanceof Error ? error.message : String(error));

// The `plugin` value of a tool's tool.json; undefined for a tool that is no plug-in.
function contractOf(toolDir) {
  const meta = JSON.parse(readFileSync(join(toolDir, 'tool.json'), 'utf8'));
  return meta?.plugin;
}

function ruleFiles(toolDir) {
  const dir = join(toolDir, SHIPPED_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => ({ name: file.slice(0, -'.md'.length), text: readRuleText(join(dir, file)) }));
}

// One candidate: its plug-in, null for a tool without the key; throws the reason it cannot be loaded.
async function loadPlugin(harnessDir, tool) {
  const toolDir = join(harnessDir, tool);
  const version = contractOf(toolDir);
  if (version === undefined) return null;
  if (version !== CONTRACT) throw new Error(`plug-in contract version ${JSON.stringify(version)} is not supported`);
  const problems = checkTool({ toolDir, repoRoot: resolve(harnessDir, '..', '..') });
  if (problems.length > 0) throw new Error(problems.join('; '));
  const rules = ruleFiles(toolDir);
  const module = join(toolDir, 'plugin.mjs');
  const plugin = existsSync(module) ? (await import(pathToFileURL(module).href)).default : null;
  return { tool, rules, plugin: plugin ?? null };
}

/**
 * The plug-ins of the harness folder in tool name order. One that cannot be loaded is left out with
 * an issue `<tool>: <reason>`, and the others load. `_repoRoot` is the repository the event is in: the
 * lock is read beside the tools, so that it always describes the files that are loaded.
 */
export async function loadPlugins(harnessDir, _repoRoot) {
  let tools;
  try {
    tools = Object.keys(readLock(resolve(harnessDir, '..', '..')).tools).sort();
  } catch (error) {
    return { plugins: [], issues: [{ path: 'lock.json', message: errText(error) }] };
  }
  const plugins = [];
  const issues = [];
  for (const tool of tools) {
    try {
      const loaded = await loadPlugin(harnessDir, tool);
      if (loaded !== null) plugins.push(loaded);
    } catch (error) {
      issues.push({ path: tool, message: errText(error) });
    }
  }
  return { plugins, issues };
}

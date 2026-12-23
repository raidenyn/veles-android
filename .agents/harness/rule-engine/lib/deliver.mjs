// Generated from modules/rule-engine/src/rule-engine/lib/deliver.mts by scripts/build.mts. Do not edit.
// Delivery at a skill, a `/<skill>` prompt or a successful command, the deny-once and proof gates, and
// the capped join (design D2, D4, ported from veles's scripts/agent_rules.py: _moment_rules,
// _capped_texts, _gate, _live). Pure: `decide` returns the next ledger and never mutates its arguments.
import { maskCommand } from './mask.mjs';
import { promptSkill } from './prompt.mjs';
import { ruleText } from './rules.mjs';

export const CONTEXT_CAP = 9000; // UTF-8 bytes of the emitted text
// The part of the handler's deadline the proof resolution leaves for the ledger and the session file
// (design D3); the handler owns the timer, this module only publishes the reserve.
export const PROOF_RESERVE_MS = 1500;
const RULE_SEPARATOR = '\n\n'; // one blank line between two rule texts

/**
 * The included rules and their joined text: a prefix, then each whole rule text in rule-name order,
 * at most CONTEXT_CAP UTF-8 bytes. The prefix and the blank line after it count against the cap, so
 * a stop line leaves less room for rules; when no rule fits, the text is the prefix alone, with no
 * trailing blank line.
 */
export function capped(items, prefix = '') {
  const included = [];
  const parts = [];
  let size = Buffer.byteLength(prefix, 'utf8');
  const sorted = [...items].sort(([a], [b]) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const [rule, part] of sorted) {
    if (!part) continue; // unreachable for a parsed rule; a rule with no text is never credited
    // Existing callers pass no prefix, so their first rule keeps no separator; a prefix always has one
    // blank line after it once a rule follows.
    const lead = parts.length > 0 || prefix !== '' ? RULE_SEPARATOR : '';
    const added = Buffer.byteLength(lead, 'utf8') + Buffer.byteLength(part, 'utf8');
    if (size + added > CONTEXT_CAP) continue;
    included.push(rule);
    parts.push(part);
    size += added;
  }
  const text =
    parts.length === 0
      ? prefix
      : prefix === ''
        ? parts.join(RULE_SEPARATOR)
        : `${prefix}${RULE_SEPARATOR}${parts.join(RULE_SEPARATOR)}`;
  return { included, text };
}

/** A stop block for one predicate: the line, one blank line, then the rule texts that fit. */
export function blockText(rules, line) {
  return capped(
    rules.map((rule) => [rule, ruleText(rule.body)]),
    line,
  ).text;
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The masked command split at the shell separators a gate is matched per segment with. */
export function segments(command) {
  return command.split(/[;&|\n]/);
}

/** The start and end offsets of each segment `segments` returns, split at the same characters. */
export function segmentSpans(masked) {
  const spans = [];
  let start = 0;
  for (const match of masked.matchAll(/[;&|\n]/g)) {
    spans.push({ start, end: match.index });
    start = match.index + 1;
  }
  spans.push({ start, end: masked.length });
  return spans;
}

// Whether one masked segment is gated by the rule: some gate matches it and no exempt pattern does.
function segmentGated(rule, part) {
  return (
    rule.gates.some((pattern) => pattern.regex.test(part)) && !rule.exempt.some((pattern) => pattern.regex.test(part))
  );
}

/**
 * The rules with `requires` whose gate matches one segment that none of their exempt patterns match,
 * in name order. This is the set whose proofs the handler resolves (design D2).
 */
export function requiredRules(rules, command) {
  if (rules.length === 0) return [];
  const parts = segments(maskCommand(command));
  return rules
    .filter((rule) => rule.requires.length > 0 && parts.some((part) => segmentGated(rule, part)))
    .sort(byName);
}

/**
 * The segments of the command the rule gates, as `requiredRules` tests them, each as its masked and
 * its original text sliced by one span (design D6), in command order.
 */
export function headReviewSegments(rule, command) {
  const masked = maskCommand(command);
  return segmentSpans(masked)
    .filter(({ start, end }) => segmentGated(rule, masked.slice(start, end)))
    .map(({ start, end }) => ({ masked: masked.slice(start, end), original: command.slice(start, end) }));
}

// veles's proof check: only `null` holds. A missing answer is unresolved, and an empty failure text
// still fails instead of passing on a truthiness check.
function proofFailure(name, proofs) {
  const value = proofs?.get(name);
  if (value === undefined) return `${name}: proof was not resolved`;
  if (value === null) return null;
  return value === '' ? `${name}: proof failed` : value;
}

// Each failing requires rule's deny text: the rule text, a blank line, then its failures in
// `requires` order separated by blank lines. In rule-name order.
function requiresParts(rules, proofs) {
  return rules
    .map((rule) => [rule, rule.requires.map((name) => proofFailure(name, proofs))])
    .filter(([, failures]) => failures.some((failure) => failure !== null))
    .map(([rule, failures]) => [
      rule,
      `${ruleText(rule.body)}${RULE_SEPARATOR}${failures.filter((failure) => failure !== null).join(RULE_SEPARATOR)}`,
    ])
    .sort(([a], [b]) => byName(a, b));
}

// The text cut to at most CONTEXT_CAP UTF-8 bytes on a code-point boundary, ending with `…`; a text
// that already fits is returned unchanged.
function cutToCap(text) {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= CONTEXT_CAP) return text;
  const ellipsis = '…';
  let end = CONTEXT_CAP - Buffer.byteLength(ellipsis, 'utf8');
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1;
  return `${buffer.subarray(0, end).toString('utf8')}${ellipsis}`;
}

/**
 * The capped denial text of the failing requires rules among `applied` (callers pass only rules from
 * `requiredRules`), or null when every proof holds. A denial too large for CONTEXT_CAP is truncated on
 * a UTF-8 boundary and ends with `…`; it is never dropped.
 */
export function requiresDenial(rules, proofs) {
  const parts = requiresParts(rules, proofs);
  if (parts.length === 0) return null;
  return cutToCap(parts.map(([, text]) => text).join(RULE_SEPARATOR));
}

const NAMED_FILES = 5; // the most protected files one rule's denial line names

const covers = (path, file) => file === path || file.startsWith(`${path}/`);

// The line that names what the denied edit touched: at most NAMED_FILES files, then the others' count.
function touchedLine(files) {
  const named = files
    .slice(0, NAMED_FILES)
    .map((file) => `\`${file}\``)
    .join(', ');
  const rest = files.length > NAMED_FILES ? ` and ${files.length - NAMED_FILES} more` : '';
  const what = files.length === 1 ? 'path' : 'paths';
  return `rule-engine: the edit was not made; it touches the protected ${what} ${named}${rest}.`;
}

/**
 * The capped denial of an edit that touches a protected path, or null when it touches none: for each
 * rule that protects one, in rule-name order, its text and the files it protects from this edit.
 */
export function protectedDenial(rules, files) {
  const parts = [...rules].sort(byName).flatMap((rule) => {
    const hit = files.filter((file) => rule.protects.some((path) => covers(path, file)));
    return hit.length === 0 ? [] : [`${ruleText(rule.body)}${RULE_SEPARATOR}${touchedLine(hit)}`];
  });
  return parts.length === 0 ? null : cutToCap(parts.join(RULE_SEPARATOR));
}

// The gate patterns a requires rule matched, per segment, as the ledger records them.
function gatePatterns(rule, command) {
  const parts = segments(maskCommand(command));
  return sorted(
    rule.gates.filter((pattern) => parts.some((part) => pattern.regex.test(part))).map((pattern) => pattern.source),
  );
}

/** The entry for rule when it was recorded at the current generation, or null. */
function liveEntry(ledger, rule) {
  const entry = ledger.entries[rule.name];
  if (entry === undefined || entry.sha256 !== rule.sha256 || entry.generation < ledger.generation) return null;
  return entry;
}

// Whether the event's skill is one the rule's `skills` lists. A SKILL.md read also answers to each
// listed name's part after the last `:` (veles `_skill_dirs`); a Skill call matches exactly.
function skillMatches(rule, event) {
  const skill = event.skill;
  if (skill === undefined) return false;
  if (rule.skills.includes(skill)) return true;
  if (event.skillVia !== 'read') return false;
  return rule.skills.some((name) => name.slice(name.lastIndexOf(':') + 1) === skill);
}

const sorted = (values) => [...new Set(values)].sort();

// veles's SessionState.put: a live entry keeps its patterns and triggers and gains the new ones, and
// stays delivered once either step delivered; an entry of another generation is replaced.
function put(ledger, rule, state, patterns, triggers) {
  const existing = liveEntry(ledger, rule);
  const entry = {
    sha256: rule.sha256,
    generation: ledger.generation,
    state: existing?.state === 'delivered' || state === 'delivered' ? 'delivered' : 'pending',
    patterns: sorted([...(existing?.patterns ?? []), ...patterns]),
    triggers: sorted([...(existing?.triggers ?? []), ...triggers]),
  };
  return { ...ledger, entries: { ...ledger.entries, [rule.name]: entry } };
}

// The rules a `/skill` prompt matched, each with its one trigger.
function promptMatches(rules, event) {
  const skill = promptSkill(event.prompt ?? '');
  if (skill === null) return [];
  const trigger = `skill:${skill}`;
  return rules.filter((rule) => rule.skills.includes(skill)).map((rule) => [rule, [trigger]]);
}

// The triggers one rule matched on a successful tool event.
function ruleTriggers(rule, event, command) {
  const triggers = [];
  if (skillMatches(rule, event)) triggers.push(`skill:${event.skill}`);
  if (command !== null) {
    for (const pattern of rule.commands) {
      if (pattern.regex.test(command)) triggers.push(`command:${pattern.source}`);
    }
  }
  return triggers;
}

// The rules a successful tool event matched, each with its sorted triggers.
function toolMatches(rules, event, command) {
  const matches = [];
  for (const rule of rules) {
    const triggers = ruleTriggers(rule, event, command);
    if (triggers.length > 0) matches.push([rule, sorted(triggers)]);
  }
  return matches;
}

// veles's _moment_rules: the rules and the triggers this event matched, sorted by rule name.
function momentMatches(rules, event) {
  if (event.type === 'prompt') return promptMatches(rules, event);
  if (event.type !== 'tool.after' || event.ok !== true) return [];
  const command = event.tool?.kind === 'shell' && typeof event.command === 'string' ? maskCommand(event.command) : null;
  return toolMatches(rules, event, command);
}

function moment(rules, ledger, event) {
  const fresh = [];
  for (const [rule, triggers] of momentMatches(rules, event)) {
    const entry = liveEntry(ledger, rule);
    if (entry !== null && entry.state === 'delivered' && triggers.every((trigger) => entry.triggers.includes(trigger)))
      continue;
    fresh.push([rule, triggers]);
  }
  const { included, text } = capped(fresh.map(([rule]) => [rule, ruleText(rule.body)]));
  if (included.length === 0) return { result: null, ledger };
  const matched = new Map(fresh);
  let next = ledger;
  for (const rule of included) {
    next = put(next, rule, 'delivered', liveEntry(next, rule)?.patterns ?? [], matched.get(rule) ?? []);
  }
  return { result: { context: text }, ledger: next };
}

// The deny-once rules the command matched, and the ledger after an already-confirmed rule was recorded.
function gateRules(rules, ledger, command) {
  const denied = new Map();
  const masked = maskCommand(command);
  let next = ledger;
  for (const rule of rules) {
    if (rule.requires.length > 0) continue; // follows the requires branch through requiredRules
    const patterns = sorted(
      rule.gates.filter((pattern) => pattern.regex.test(masked)).map((pattern) => pattern.source),
    );
    if (patterns.length === 0) continue;
    const entry = liveEntry(next, rule);
    if (entry === null) {
      denied.set(rule.name, { rule, patterns, state: 'pending' });
    } else if (entry.state === 'pending') {
      if (patterns.some((pattern) => entry.patterns.includes(pattern))) {
        next = put(next, rule, 'delivered', entry.patterns, []);
      } else {
        denied.set(rule.name, { rule, patterns: sorted([...patterns, ...entry.patterns]), state: 'pending' });
      }
    }
  }
  return { denied, ledger: next };
}

// The denial text and the rules it records: the failing requires texts, then the deny-once texts
// that fit the remaining budget, in rule-name order.
function gateText(failing, denyOnce) {
  if (failing.length === 0) return capped(denyOnce);
  const failingText = failing.map(([, part]) => part).join(RULE_SEPARATOR);
  if (Buffer.byteLength(failingText, 'utf8') > CONTEXT_CAP) {
    // The denial never fits with anything else, so the cut is the whole text and every failing
    // requires rule stays recorded.
    return { included: failing.map(([rule]) => rule), text: cutToCap(failingText) };
  }
  let remaining = CONTEXT_CAP - Buffer.byteLength(failingText, 'utf8');
  const kept = denyOnce
    .sort(([a], [b]) => byName(a, b))
    .filter(([, part]) => {
      const cost = Buffer.byteLength(RULE_SEPARATOR, 'utf8') + Buffer.byteLength(part, 'utf8');
      if (cost > remaining) return false;
      remaining -= cost;
      return true;
    });
  const merged = [...failing, ...kept].sort(([a], [b]) => byName(a, b));
  return { included: merged.map(([rule]) => rule), text: merged.map(([, part]) => part).join(RULE_SEPARATOR) };
}

// Record one rule the gate denied: a failing requires rule by its gate patterns, a deny-once rule by
// the patterns and state its denial set.
function recordGateRule(ledger, rule, denied, command) {
  if (rule.requires.length > 0) return put(ledger, rule, 'delivered', gatePatterns(rule, command), []);
  const { patterns, state } = denied.get(rule.name);
  return put(ledger, rule, state, patterns, []);
}

// veles's _gate: a rule without `requires` is denied once, confirmed on a pending pattern, denied
// again with the union for another gate, and passed once delivered. A rule with `requires` is denied
// on every matching call while any proof fails, recorded delivered, and untouched when they hold.
// Inclusion picks the failing requires denials first, truncating them rather than dropping them, and
// fits deny-once rules into the remaining budget; the texts are emitted in rule-name order.
function gate(rules, ledger, event, proofs) {
  const command = event.tool?.kind === 'shell' && typeof event.command === 'string' ? event.command : null;
  if (command === null) return { result: null, ledger };
  const failing = requiresParts(requiredRules(rules, command), proofs);
  const { denied, ledger: next } = gateRules(rules, ledger, command);
  const denyOnce = [...denied.values()].map(({ rule }) => [rule, ruleText(rule.body)]);
  const { included, text } = gateText(failing, denyOnce);
  let recorded = next;
  for (const rule of included) recorded = recordGateRule(recorded, rule, denied, command);
  if (included.length === 0) return { result: null, ledger: recorded };
  return { result: { deny: text }, ledger: recorded };
}

/** The result of one event and the ledger to write; records nothing when the event is not a moment or a gate. */
export function decide(rules, ledger, event, proofs) {
  switch (event.type) {
    case 'prompt':
    case 'tool.after':
      return moment(rules, ledger, event);
    case 'tool.before':
      return gate(rules, ledger, event, proofs);
    default:
      return { result: null, ledger };
  }
}

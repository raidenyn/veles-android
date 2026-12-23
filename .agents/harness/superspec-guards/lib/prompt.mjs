// Generated from modules/rule-engine/api/lib/prompt.mts by scripts/build.mts. Do not edit.
/** The `<name>` of a prompt whose first word is `/<name>`, or null. */
export function promptSkill(prompt) {
  if (!prompt) return null;
  const match = /^\s*(\S+)/.exec(prompt);
  if (match === null) return null;
  const word = match[1];
  if (!word.startsWith('/') || word.length < 2) return null;
  return word.slice(1);
}

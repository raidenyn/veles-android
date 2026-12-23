// Generated from modules/execution/src/conductor-guards/lib/selector.mts by scripts/build.mts. Do not edit.
// The PR a gated `gh pr ready|merge` segment names (design D2, D11). Pure: the gate that matched is
// run on the masked segment, `-R`/`--repo` is taken from the same span of the original text, and the
// words after the match are read by the subcommand's option table. Texts are bare; the caller adds
// the `head-review: ` prefix and the recovery line.

export const CONTINUED = 'the command continues on the next line; write gh pr ready/merge on one line';

const REPO_OPTIONS = ['-R', '--repo'];
const VALUE_OPTIONS = {
  ready: REPO_OPTIONS,
  merge: [
    ...REPO_OPTIONS,
    '-t',
    '--subject',
    '-b',
    '--body',
    '-F',
    '--body-file',
    '-A',
    '--author-email',
    '--match-head-commit',
  ],
};
const HELP = ['-h', '--help'];
const FLAG_OPTIONS = {
  ready: ['--undo', ...HELP],
  merge: [
    '--auto',
    '--admin',
    '-d',
    '--delete-branch',
    '--disable-auto',
    '-m',
    '--merge',
    '-r',
    '--rebase',
    '-s',
    '--squash',
    ...HELP,
  ],
};
// A selector or `-R` value holding one of these is not a literal the check can read.
const UNSAFE = /[$()`*?[]/;
const REDIRECT = /^\d*[<>]/;
const ENV_REPO = /(?:^|[\s;&|\n(`])GH_(?:REPO|HOST)=/;
const SPAN_REPO = /(?:^|\s)(?:-R|--repo)(?:=|\s+|(?=[^\s=]))("[^"]*"|'[^']*'|\S+)/g;
const BLANK = /[ \t\r]/;

// Thrown inside the read; readTarget turns it into the `cannot tell which PR` text.
class Unreadable extends Error {}

const fail = () => {
  throw new Unreadable();
};

/**
 * The selector and `-R` repository of one gated segment, or the bare failure text. `masked` and
 * `original` are the same segment of the masked and the original command (equal offsets).
 */
export function readTarget(gates, masked, original) {
  const unreadable = { error: `cannot tell which PR ${original.trim()} names` };
  if (continued(original)) return { error: CONTINUED };
  const match = firstMatch(gates, masked);
  if (match === null) return unreadable;
  const end = match.index + match[0].length;
  const span = original.slice(match.index, end);
  if (ENV_REPO.test(span)) return { error: `cannot tell which repository ${original.trim()} targets` };
  if (laterMatch(gates, masked, end)) return unreadable;
  try {
    return readCall(match[0], span, original.slice(end), masked.slice(end), insideBacktick(masked, end));
  } catch (error) {
    if (error instanceof Unreadable) return unreadable;
    throw error;
  }
}

// Whether the segment ends in a backslash that escapes the newline after it.
function continued(original) {
  const trailing = /\\+$/.exec(original);
  return trailing !== null && trailing[0].length % 2 === 1;
}

const once = (re, extra = '') => new RegExp(re.source, re.flags.replace(/[gy]/g, '') + extra);

function firstMatch(gates, masked) {
  let best = null;
  for (const gate of gates) {
    const match = once(gate).exec(masked);
    if (match !== null && (best === null || match.index < best.index)) best = match;
  }
  return best;
}

// Whether any gate matches again at or after the end of the first match: a second call.
function laterMatch(gates, masked, end) {
  return gates.some((gate) => {
    const re = once(gate, 'g');
    re.lastIndex = end;
    return re.exec(masked) !== null;
  });
}

// Whether the match end lies inside a backtick substitution, so the next lone backtick closes it.
function insideBacktick(masked, end) {
  const ticks = masked.slice(0, end).match(/(?<!\\)`/g);
  return (ticks?.length ?? 0) % 2 === 1;
}

function readCall(matched, span, rest, maskedRest, inBacktick) {
  const sub = /merge$/.test(matched) ? 'merge' : /ready$/.test(matched) ? 'ready' : fail();
  const state = { sub, selector: null, ghRepo: null, pending: null, afterDashDash: false };
  for (const value of spanRepos(span)) assign(state, '-R', value);
  for (const word of readWords(rest, maskedRest, inBacktick)) {
    if (step(state, word)) break;
  }
  if (state.pending !== null) fail();
  return { selector: state.selector, ghRepo: state.ghRepo };
}

// The `-R`/`--repo` values between `gh` and the subcommand, unquoted.
function spanRepos(span) {
  return [...span.matchAll(SPAN_REPO)].map((match) => cook(match[1]));
}

// The words after the match, up to the end, a comment, or a word that stops the read.
function readWords(text, masked, inBacktick) {
  const words = [];
  let i = skipBlank(text, 0);
  while (i < text.length && !commentAt(text, masked, i)) {
    const scan = scanWord(text, i, inBacktick);
    if (scan.word.raw !== '') words.push(scan.word);
    if (scan.stop) break;
    i = skipBlank(text, scan.end);
  }
  return words;
}

function skipBlank(text, from) {
  let i = from;
  while (i < text.length && BLANK.test(text[i])) i += 1;
  return i;
}

// A word whose first character the mask blanked starts a `#` comment.
const commentAt = (text, masked, i) => masked[i] === ' ' && text[i] !== ' ';

function scanWord(text, start, inBacktick) {
  let i = start;
  let stop = false;
  while (i < text.length && !BLANK.test(text[i])) {
    const ch = text[i];
    if (ch === ')' || (ch === '`' && inBacktick)) {
      stop = true;
      break;
    }
    i = skipPart(text, i);
  }
  const raw = text.slice(start, i);
  return { word: { raw, value: cook(raw) }, end: i, stop };
}

// The offset after the quoted text, escape or group that starts at i, or after the one character.
function skipPart(text, i) {
  const ch = text[i];
  if (ch === "'") return closing(text, i + 1, "'");
  if (ch === '"') return closing(text, i + 1, '"');
  if (ch === '`') return closing(text, i + 1, '`');
  if (ch === '\\') return Math.min(i + 2, text.length);
  if (ch === '$' && text[i + 1] === '(') return closeGroup(text, i + 2);
  return i + 1;
}

// The offset after the next `quote` from `from`, skipping backslash escapes outside single quotes.
function closing(text, from, quote) {
  let i = from;
  while (i < text.length) {
    if (text[i] === quote) return i + 1;
    i += text[i] === '\\' && quote !== "'" ? 2 : 1;
  }
  return fail();
}

// The offset after the `)` that balances a `$(` whose body starts at `from`.
function closeGroup(text, from) {
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') depth -= 1;
    if (depth === 0) return i + 1;
  }
  return fail();
}

// The word as the shell passes it on: quotes removed, backslash escapes resolved.
function cook(raw) {
  return raw.replace(
    /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/gs,
    (_all, single, double, escaped) =>
      single ?? (double === undefined ? escaped : double.replace(/\\([$`"\\\n])/g, '$1')),
  );
}

// Read one word into the state; true when the read stops before it.
function step(state, word) {
  if (state.pending !== null) {
    if (REDIRECT.test(word.raw)) fail();
    assign(state, state.pending, word.value);
    state.pending = null;
    return false;
  }
  if (REDIRECT.test(word.raw)) return state.selector === null ? fail() : true;
  if (!state.afterDashDash && word.value === '--') state.afterDashDash = true;
  else if (!state.afterDashDash && word.value.length > 1 && word.value.startsWith('-')) option(state, word.value);
  else argument(state, word.value);
  return false;
}

function option(state, text) {
  if (text.startsWith('--')) longOption(state, text);
  else shortCluster(state, text);
}

function longOption(state, text) {
  const eq = text.indexOf('=');
  const name = eq < 0 ? text : text.slice(0, eq);
  if (VALUE_OPTIONS[state.sub].includes(name)) {
    if (eq < 0) state.pending = name;
    else assign(state, name, text.slice(eq + 1));
  } else if (eq >= 0 || !FLAG_OPTIONS[state.sub].includes(name)) {
    fail();
  }
}

// `-sd` letter by letter; a letter that takes a value takes the rest of the word (`-Ra/b`, `-tfoo`)
// or the next word.
function shortCluster(state, text) {
  for (let k = 1; k < text.length; k += 1) {
    const name = `-${text[k]}`;
    if (VALUE_OPTIONS[state.sub].includes(name)) {
      const tail = text.slice(k + 1);
      if (tail === '') state.pending = name;
      else assign(state, name, tail.replace(/^=/, ''));
      return;
    }
    if (!FLAG_OPTIONS[state.sub].includes(name)) fail();
  }
}

function assign(state, name, value) {
  if (!REPO_OPTIONS.includes(name)) return;
  if (state.ghRepo !== null || value === '' || UNSAFE.test(value)) fail();
  state.ghRepo = value;
}

function argument(state, value) {
  if (state.selector !== null || value === '' || value.startsWith('-') || UNSAFE.test(value)) fail();
  state.selector = value;
}

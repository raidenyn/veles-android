// Generated from modules/rule-engine/api/lib/mask.mts by scripts/build.mts. Do not edit.
// The shell mask a hooked-rule regex sees (design D1): an index-walking scanner over a copy of the
// command where every character that does not run becomes a space. Newlines, quotes, a heredoc's
// delimiter word and its closing delimiter line keep their place, so `segments()`, `^` and
// `\n`-anchored patterns see the same layout. Substitutions the shell runs stay unmasked.

// The test's step meter of the running call. Masking is synchronous and never re-enters, so one
// module slot serves the whole scan; `maskCommand` sets it and restores the previous value.
let meter;

// One step per character the scanner visits, so a pass that walks the input again per character
// (quadratic) shows up as more steps than the input length allows.
const visit = (steps = 1) => {
  if (meter !== undefined) meter.steps += steps;
};

/** The command with every character that does not run replaced by a space; same length. */
export function maskCommand(command, steps) {
  const outer = meter;
  meter = steps;
  try {
    const output = command.split('');
    visit(command.length);
    try {
      const stack = [{ kind: 'plain', closer: null, depth: 0 }];
      runScanner(command, output, stack, [], 0, command.length, false);
    } catch {
      // Masking never fails (design D1): a pathological nesting returns the raw command, which errs
      // toward gating and keeps the length and newlines.
      return command;
    }
    return output.join('');
  } finally {
    meter = outer;
  }
}

// Walk the command from start to end, dispatching on the top mode. With stopWhenEmpty a pushed
// substitution frame is the only one left, so the loop returns once its closer pops it.
function runScanner(command, output, stack, heredocs, start, end, stopWhenEmpty) {
  let i = start;
  while (i < end && (!stopWhenEmpty || stack.length > 0)) {
    visit();
    const mode = stack[stack.length - 1];
    const at = i;
    let next = i + 1;
    switch (mode.kind) {
      case 'plain':
        next = stepPlain(command, output, i, stack, heredocs, end);
        break;
      case 'double':
        next = stepDouble(command, output, i, stack, end);
        break;
      case 'single':
        next = stepSingle(command, output, i, stack);
        break;
      case 'ansi':
        next = stepAnsi(command, output, i, stack, end);
        break;
      case 'comment':
        next = stepComment(command, output, i, stack);
        break;
    }
    i = next;
    if ((mode.kind === 'plain' || mode.kind === 'comment') && heredocs.length > 0 && command[at] === '\n') {
      i = maskHeredocBodies(command, output, i, heredocs, end);
    }
  }
  return i;
}

function stepPlain(command, output, i, stack, heredocs, end) {
  const ch = command[i];
  const mode = stack[stack.length - 1];
  if (ch === '\\') return Math.min(i + 2, end);
  if (ch === '$') return stepDollar(command, i, stack, end);
  if (ch === '`') return stepBacktick(i, stack, mode);
  if (ch === "'") {
    stack.push({ kind: 'single' });
    return i + 1;
  }
  if (ch === '"') {
    stack.push({ kind: 'double' });
    return i + 1;
  }
  if (ch === '#' && isWordStart(command, i)) {
    output[i] = ' ';
    stack.push({ kind: 'comment' });
    return i + 1;
  }
  if (ch === '<' && command[i + 1] === '<') return stepHeredocStart(command, i, heredocs, mode);
  return stepParens(command, i, stack, mode, end);
}

// `$'…'`, `$((…))` and `$(…)` are checked before a lone `$`, which is plain text.
function stepDollar(command, i, stack, end) {
  const next = command[i + 1];
  if (next === "'") {
    stack.push({ kind: 'ansi' });
    return i + 2;
  }
  if (next === '(' && command[i + 2] === '(') return skipJoinedHash(command, scanArith(command, i + 1, end));
  if (next === '(') {
    stack.push({ kind: 'plain', closer: ')', depth: 0 });
    return i + 2;
  }
  return i + 1;
}

function stepBacktick(i, stack, mode) {
  if (mode.closer === '`') stack.pop();
  else stack.push({ kind: 'plain', closer: '`', depth: 0 });
  return i + 1;
}

// A bare `((` at word start is arithmetic; a `(` and `)` otherwise only matter inside a pushed
// `$(` substitution, where they count so the frame closes at its own parenthesis.
function stepParens(command, i, stack, mode, end) {
  const ch = command[i];
  if (ch === '(' && command[i + 1] === '(' && isWordStart(command, i)) {
    return skipJoinedHash(command, scanArith(command, i, end));
  }
  if (ch === '(' && mode.closer === ')') {
    mode.depth += 1;
    return i + 1;
  }
  if (ch === ')' && mode.closer === ')') {
    if (mode.depth === 0) {
      stack.pop();
      return skipJoinedHash(command, i + 1);
    }
    mode.depth -= 1;
  }
  return i + 1;
}

// A `#` immediately after a closed `$(` or arithmetic is part of the same word (`$(a)#` is `a#`), so
// step over it instead of reading it as a comment.
function skipJoinedHash(command, i) {
  return command[i] === '#' ? i + 1 : i;
}

// Arithmetic keeps every character; it closes on the `))` that brings its count back to zero.
function scanArith(command, start, end) {
  let depth = 2;
  let i = start + 2;
  while (i < end) {
    visit();
    const ch = command[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return end;
}

function stepDouble(command, output, i, stack, end) {
  const ch = command[i];
  if (ch === '\\') {
    maskPair(command, output, i, end);
    return Math.min(i + 2, end);
  }
  if (ch === '"') {
    stack.pop();
    return i + 1;
  }
  if (ch === '$' && command[i + 1] === '(' && command[i + 2] === '(') return scanArith(command, i + 1, end);
  if (ch === '$' && command[i + 1] === '(') {
    stack.push({ kind: 'plain', closer: ')', depth: 0 });
    return i + 2;
  }
  if (ch === '`') {
    stack.push({ kind: 'plain', closer: '`', depth: 0 });
    return i + 1;
  }
  if (ch !== '\n') output[i] = ' ';
  return i + 1;
}

function stepSingle(command, output, i, stack) {
  const ch = command[i];
  if (ch === "'") {
    stack.pop();
    return i + 1;
  }
  if (ch !== '\n') output[i] = ' ';
  return i + 1;
}

function stepAnsi(command, output, i, stack, end) {
  const ch = command[i];
  if (ch === '\\') {
    maskPair(command, output, i, end);
    return Math.min(i + 2, end);
  }
  if (ch === "'") {
    stack.pop();
    return i + 1;
  }
  if (ch !== '\n') output[i] = ' ';
  return i + 1;
}

function stepComment(command, output, i, stack) {
  if (command[i] === '\n') {
    stack.pop();
    return i + 1;
  }
  output[i] = ' ';
  return i + 1;
}

// `<<'X'`, `<<"X"` and `<<\X` mark the body literal; `<<<` is a here-string, not a heredoc. A
// heredoc that opens in a substitution frame records its closer, because bash 5.3 also ends the
// body on a delimiter line that closes the substitution (`EOF)`, `EOF )`, the backtick form).
function stepHeredocStart(command, i, heredocs, mode) {
  if (command[i + 2] === '<') return i + 3;
  let next = i + 2;
  let stripTabs = false;
  if (command[next] === '-') {
    stripTabs = true;
    next += 1;
  }
  const word = readHeredocWord(command, next);
  if (word === null) return next;
  heredocs.push({ delimiter: word.delimiter, literal: word.literal, stripTabs, substitutionCloser: mode.closer });
  return word.next;
}

// The delimiter word keeps its quotes and escapes in the output so a second pass finds it again.
function readHeredocWord(command, start) {
  let i = start;
  while (i < command.length && isHorizontalBlank(command[i])) {
    visit();
    i += 1;
  }
  if (i >= command.length || isHeredocWordEnd(command[i])) return null;
  let delimiter = '';
  let literal = false;
  while (i < command.length && !isHeredocWordEnd(command[i])) {
    visit();
    const part = readWordPart(command, i);
    delimiter += part.text;
    if (part.quoted) literal = true;
    i = part.next;
  }
  return { delimiter, literal, next: i };
}

function readWordPart(command, i) {
  const ch = command[i];
  if (ch === "'") return readSingleWordPart(command, i);
  if (ch === '"') return readDoubleWordPart(command, i);
  if (ch === '\\') {
    const text = i + 1 < command.length ? command[i + 1] : '';
    return { text, quoted: true, next: Math.min(i + 2, command.length) };
  }
  return { text: ch, quoted: false, next: i + 1 };
}

function readSingleWordPart(command, i) {
  const close = command.indexOf("'", i + 1);
  visit((close === -1 ? command.length : close + 1) - (i + 1));
  if (close === -1) return { text: command.slice(i + 1), quoted: true, next: command.length };
  return { text: command.slice(i + 1, close), quoted: true, next: close + 1 };
}

function readDoubleWordPart(command, i) {
  let text = '';
  let j = i + 1;
  while (j < command.length && command[j] !== '"') {
    visit();
    if (command[j] === '\\' && j + 1 < command.length) {
      text += command[j + 1];
      j += 2;
    } else {
      text += command[j];
      j += 1;
    }
  }
  return { text, quoted: true, next: j < command.length ? j + 1 : j };
}

// Drain every queued heredoc in opening order, then clear the queue. A body that never closes
// masks to the end, so the later heredocs never start.
function maskHeredocBodies(command, output, start, heredocs, end) {
  let i = start;
  for (const heredoc of heredocs) {
    i = maskHeredocBody(command, output, i, heredoc, end);
    if (i >= end) break;
  }
  heredocs.length = 0;
  return i;
}

// Find the raw closing delimiter line first, then mask only the body before it. Substitutions are
// bounded by that body end, so an unterminated one cannot eat the delimiter or the commands after
// the heredoc. A delimiter line that closes the substitution the heredoc opened in resumes at that
// closer, which the plain scanner pops.
function maskHeredocBody(command, output, start, heredoc, end) {
  const { bodyEnd, resume } = findHeredocBodyEnd(command, start, heredoc, end);
  maskHeredocRegion(command, output, start, bodyEnd, heredoc.literal);
  return resume;
}

function findHeredocBodyEnd(command, start, heredoc, end) {
  let i = start;
  while (i < end) {
    visit();
    const lineEnd = lineEndAt(command, i, end);
    const textEnd = lineEnd > i && command[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
    const resume = heredocDelimiterEnd(command, i, lineEnd, textEnd, heredoc, end);
    if (resume !== null) return { bodyEnd: i, resume };
    if (lineEnd >= end) break;
    i = lineEnd + 1;
  }
  return { bodyEnd: end, resume: end };
}

// A body line ends the heredoc when it equals the delimiter, or, in a substitution, when it starts
// with the delimiter, optional blanks, and the closer of the substitution it opened in.
function heredocDelimiterEnd(command, start, lineEnd, textEnd, heredoc, end) {
  const line = command.slice(start, textEnd);
  const compared = heredoc.stripTabs ? line.replace(/^\t+/, '') : line;
  if (compared === heredoc.delimiter) return lineEnd < end ? lineEnd + 1 : lineEnd;
  const closer = heredoc.substitutionCloser;
  if (closer === null) return null;
  return substitutionCloserEnd(command, start, textEnd, heredoc, closer);
}

// The index of the closer that ends the body: the delimiter, optional horizontal blanks, then the
// closer. `<<-` strips leading tabs before the delimiter, as the delimiter match does.
function substitutionCloserEnd(command, start, textEnd, heredoc, closer) {
  let i = start;
  if (heredoc.stripTabs)
    while (i < textEnd && command[i] === '\t') {
      visit();
      i += 1;
    }
  if (!command.startsWith(heredoc.delimiter, i)) return null;
  i += heredoc.delimiter.length;
  while (i < textEnd && isHorizontalBlank(command[i])) {
    visit();
    i += 1;
  }
  return i < textEnd && command[i] === closer ? i : null;
}

function lineEndAt(command, start, end) {
  const found = command.indexOf('\n', start);
  visit((found === -1 ? command.length : found + 1) - start);
  return found === -1 || found >= end ? end : found;
}

function maskHeredocRegion(command, output, start, end, literal) {
  let i = start;
  while (i < end) {
    visit();
    if (literal) {
      maskBodyChar(command, output, i, end);
      i += 1;
    } else {
      i = stepBody(command, output, i, end);
    }
  }
}

// A heredoc body follows the double-mode rules without a closing `"`: substitutions run, the rest
// is masked. The opening delimiter's quoting decides whether this loop is used at all.
function stepBody(command, output, i, end) {
  const ch = command[i];
  if (ch === '\\') {
    maskBodyChar(command, output, i, end);
    if (i + 1 < end) maskBodyChar(command, output, i + 1, end);
    return Math.min(i + 2, end);
  }
  if (ch === '$' && command[i + 1] === '(' && command[i + 2] === '(') return scanArith(command, i + 1, end);
  if (ch === '$' && command[i + 1] === '(') return scanSubstitution(command, output, i + 2, end);
  if (ch === '`') return scanBacktick(command, output, i + 1, end);
  maskBodyChar(command, output, i, end);
  return i + 1;
}

// Newlines, and a `\r` that is a line ending, stay so the layout is unchanged.
function maskBodyChar(command, output, i, end) {
  const ch = command[i];
  if (ch === '\n') return;
  if (ch === '\r' && (i + 1 === end || command[i + 1] === '\n')) return;
  output[i] = ' ';
}

// A substitution the shell runs keeps its text, with the ordinary masking applied inside it.
function scanSubstitution(command, output, start, end) {
  const stack = [{ kind: 'plain', closer: ')', depth: 0 }];
  return runScanner(command, output, stack, [], start, end, true);
}

function scanBacktick(command, output, start, end) {
  const stack = [{ kind: 'plain', closer: '`', depth: 0 }];
  return runScanner(command, output, stack, [], start, end, true);
}

function maskPair(command, output, i, end) {
  output[i] = ' ';
  if (i + 1 < end && command[i + 1] !== '\n') output[i + 1] = ' ';
}

// "Word start" for `#`: the command start, whitespace, a separator or a parenthesis, unless an
// unescaped backslash escaped that previous character (`echo a\ #b` keeps its `#`).
function isWordStart(command, i) {
  if (i === 0) return true;
  const previous = command[i - 1];
  if (!isBlank(previous) && !';&|()<>'.includes(previous)) return false;
  return !isEscaped(command, i - 1);
}

// Whether the character at an index is escaped by an odd run of backslashes before it.
function isEscaped(command, i) {
  let count = 0;
  let j = i - 1;
  while (j >= 0 && command[j] === '\\') {
    visit();
    count += 1;
    j -= 1;
  }
  return count % 2 === 1;
}

function isHeredocWordEnd(ch) {
  return isBlank(ch) || ';&|<>()'.includes(ch);
}

function isBlank(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\v' || ch === '\f';
}

function isHorizontalBlank(ch) {
  return ch === ' ' || ch === '\t';
}

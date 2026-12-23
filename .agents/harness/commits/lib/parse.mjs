// Generated from modules/commits/src/commits/lib/parse.mts by scripts/build.mts. Do not edit.
// Message parsing (design D2 and D6), in memory only: file mode removes git's comment lines and
// everything from the scissors tail, title mode strips trailing newlines, range mode keeps a stored
// message as git wrote it, and every mode splits the lines after the header into body and footer.

export const SCISSORS_TAIL = ' ------------------------ >8 ------------------------';

// The footer starts at its first line matching one of these, as conventional-commits-parser does:
// a trailer token with a value, or a BREAKING CHANGE note (design D6).
const FOOTER_TOKEN = /^\s*(?:BREAKING CHANGE|[\w-]+)(?::\s+|\s+#).+/i;
const NOTE = /^[\s|*]*(BREAKING CHANGE|BREAKING-CHANGE)[:\s]+/i;

// The permissive header parse the conventional rules work on (design D6).
const HEADER_PARTS = /^(\w*)(?:\((.*)\))?(!)?: (.*)$/;

/** CRLF and lone CR to LF, as readCommitFile does, so a line split is the message's own. */
function toLf(text) {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

// The cut line of git's scissors tail, or the end when there is none (today's exact indexOf).
function scissorsCut(lines, commentChar) {
  const cut = lines.indexOf(commentChar + SCISSORS_TAIL);
  return cut === -1 ? lines.length : cut;
}

// File mode: the lines before the scissors tail without git's comment lines; title mode: the
// argument itself with only its trailing newlines removed (today's title check); range mode: the
// stored lines as they are (design D2).
function messageLines(text, mode, commentChar) {
  if (mode === 'title') return text.replace(/\n+$/, '').split('\n');
  const lines = toLf(text).split('\n');
  if (mode === 'range') return lines;
  return lines.slice(0, scissorsCut(lines, commentChar)).filter((line) => !line.startsWith(commentChar));
}

/** The first line that is not blank, or -1; file mode already dropped its comment lines. */
function firstContentLine(lines) {
  return lines.findIndex((line) => line.trim() !== '');
}

/** Lines without the blank ones at both ends, as the body is (design D6). */
function trimBlank(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start += 1;
  while (end > start && lines[end - 1].trim() === '') end -= 1;
  return lines.slice(start, end);
}

/** The body and footer of the lines after the header: the footer runs from its first line to the end. */
export function splitFooter(after) {
  const start = after.findIndex((line) => FOOTER_TOKEN.test(line) || NOTE.test(line));
  if (start === -1) return { body: trimBlank(after), footer: [] };
  return { body: trimBlank(after.slice(0, start)), footer: after.slice(start) };
}

/** One message parsed by its mode's rules (design D2), with the same body and footer split in all modes. */
export function parseMessage(text, mode, commentChar = '#') {
  const lines = messageLines(text, mode, commentChar);
  // Title mode always checks its first line, even an empty one; the other modes may find none.
  const headerIndex = mode === 'title' ? 0 : firstContentLine(lines);
  const header = headerIndex === -1 ? null : lines[headerIndex];
  const after = headerIndex === -1 ? [] : lines.slice(headerIndex + 1);
  const { body, footer } = splitFooter(after);
  const secondLine = headerIndex === -1 ? null : (lines[headerIndex + 1] ?? null);
  return { header, lines, headerIndex, body, footer, secondLine };
}

/** The header's permissive parts (design D6): empty strings and no bang when it does not match. */
export function headerParts(header) {
  const match = HEADER_PARTS.exec(header);
  if (match === null) return { type: '', scope: '', subject: '', bang: false };
  return { type: match[1], scope: match[2] ?? '', subject: match[4], bang: match[3] === '!' };
}

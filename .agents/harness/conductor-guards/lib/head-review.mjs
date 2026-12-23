// Generated from modules/execution/src/conductor-guards/lib/head-review.mts by scripts/build.mts. Do not edit.
// The head-review check (spec "Head-review check", design D0–D4, D11): whether a Superspec PR's
// `Head review: … head <sha>` line covers the PR head. It reads the PR with `gh pr view`, checks its
// repository, fetches the base and head into private refs, decides the scope, reads the record and
// judges every commit after it. Every process goes through the injected `Runner`, so the handler can
// run it through the supervisor and the CLI through `execFile`.
import { randomBytes } from 'node:crypto';

export const HEAD_REVIEW = 'head-review';
export const RECOVERY_NO_PR = 'Fix the problem above and run the command again. The owner can run the command by hand.';
export const RECOVERY = (n) =>
  `Recover: run the finalize head review (step 9) on the current head (first gh pr ready ${n} --undo if the PR is ready), then gh pr ready ${n} and gh pr merge ${n} --auto again. The owner can run the command by hand.`;

// Settings that would change the output the check parses are pinned on every git call.
const GIT = [
  'git',
  '-c',
  'core.quotePath=false',
  '-c',
  'log.showSignature=false',
  '-c',
  'log.diffMerges=off',
  '-c',
  'diff.ignoreSubmodules=none',
];
const FIELDS = 'number,url,body,headRefOid,baseRefName,isDraft';
const MARKER = '<!-- superspec:orientation -->';
const DECIDED = '## Decided without you';
const CANDIDATE = /^(?:- )?Head review: /;
const RECORD = /^(?:- )?Head review: .*, head ([0-9a-f]{7,40})\s*$/i;
const CHANGES = 'openspec/changes/';
const REF_ROOT = 'refs/agent-harness/head-review/';
const STALE_REF = /^refs\/agent-harness\/head-review\/\d+-(\d+)-[^/]+\//;
const STALE_MS = 10 * 60 * 1000;
const CLEANUP_MS = 500;
const CLEANUP_AFTER_DEADLINE_MS = 700;
const MOVED = 'the PR head moved during the check; run the command again';

// A failure of one step; its message is the bare text, without prefix or recovery.
class CheckFailure extends Error {}

function fail(text) {
  throw new CheckFailure(text);
}

const firstLine = (result) =>
  result.stderr
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? `exit ${result.code}`;

/**
 * The record of a PR body: the sha of its single `Head review: … head <sha>` line between the first two
 * `<!-- superspec:orientation -->` lines and before `## Decided without you`, or the bare failure text.
 */
export function parseRecord(body) {
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const markers = lines.flatMap((line, i) => (line.trim() === MARKER ? [i] : []));
  if (markers.length < 2) return { error: 'no Head review line' };
  const section = lines.slice(markers[0] + 1, markers[1]);
  const decided = section.findIndex((line) => line.trim() === DECIDED);
  const candidates = (decided === -1 ? section : section.slice(0, decided)).filter((line) => CANDIDATE.test(line));
  if (candidates.length === 0) return { error: 'no Head review line' };
  if (candidates.length > 1) return { error: 'several Head review lines' };
  const match = RECORD.exec(candidates[0]);
  return match === null ? { error: 'the Head review line names no head sha' } : { sha: match[1].toLowerCase() };
}

/**
 * The lower-cased `owner/name` of a GitHub URL, a PR URL, an scp-style or ssh remote, or a local path:
 * a PR URL first loses its `/pull/<n>` tail, then the last two path segments are taken, `.git` dropped.
 * Null when there are fewer than two segments.
 */
export function repoSlug(url) {
  const parts = url
    .trim()
    .replace(/\/pull\/\d+(?:[/?#].*)?$/, '')
    .split(/[/:\\]/)
    .filter((part) => part !== '');
  if (parts.length < 2) return null;
  const name = parts[parts.length - 1].replace(/\.git$/, '');
  if (name === '') return null;
  return `${parts[parts.length - 2]}/${name}`.toLowerCase();
}

// One call within the time left: none left, a timeout or a cut output fails the step.
async function bounded(state, step, argv) {
  const timeoutMs = state.input.deadline - (state.input.now ?? Date.now)();
  if (timeoutMs <= 0) fail(`${step} timed out`);
  const result = await state.input.runner(argv, timeoutMs);
  if (result.timedOut) fail(`${step} timed out`);
  if (result.truncated) fail(`${step} output was over 1 MiB`);
  return result;
}

// A bounded call whose program also started: a missing program or a spawn error fails the step.
async function run(state, step, argv) {
  const result = await bounded(state, step, argv);
  if (result.error?.includes('ENOENT')) fail(`${argv[0]} is not installed`);
  if (result.error !== undefined) fail(`${step} failed: ${result.error}`);
  return result;
}

// A call that must exit 0.
async function runOk(state, step, argv) {
  const result = await run(state, step, argv);
  if (result.code !== 0) fail(`${step} failed: ${firstLine(result)}`);
  return result;
}

const git = (...args) => [...GIT, ...args];

// Deletes the private refs of runs that started over 10 minutes ago; only a timeout or a cut listing
// fails, every other problem is ignored.
async function sweep(state) {
  const listing = await bounded(state, 'git for-each-ref', git('for-each-ref', '--format=%(refname)', REF_ROOT));
  if (listing.code !== 0 || listing.error !== undefined) return;
  const now = Date.now();
  const stale = listing.stdout.split('\n').filter((ref) => {
    const match = STALE_REF.exec(ref.trim());
    return match !== null && now - Number(match[1]) > STALE_MS;
  });
  await Promise.allSettled(stale.map((ref) => bounded(state, 'git update-ref', git('update-ref', '-d', ref.trim()))));
}

const isPullRequest = (v) =>
  v !== null &&
  typeof v === 'object' &&
  Number.isSafeInteger(v.number) &&
  typeof v.url === 'string' &&
  typeof v.body === 'string' &&
  typeof v.headRefOid === 'string' &&
  typeof v.baseRefName === 'string' &&
  typeof v.isDraft === 'boolean';

function parsePullRequest(stdout) {
  let value;
  try {
    value = JSON.parse(stdout);
  } catch {
    fail('gh pr view failed: unexpected output');
  }
  if (!isPullRequest(value)) fail('gh pr view failed: unexpected output');
  return value;
}

async function readPullRequest(state) {
  const { selector, ghRepo } = state.input;
  const argv = ['gh', 'pr', 'view'];
  if (selector !== null) argv.push(selector);
  if (ghRepo !== null) argv.push('-R', ghRepo);
  argv.push('--json', FIELDS);
  const result = await run(state, 'gh pr view', argv);
  if (result.code !== 0) {
    const auth = result.stderr.includes('gh auth login') || result.stderr.includes('authentication');
    fail(auth ? 'gh is not authenticated (gh auth status)' : `gh pr view failed: ${firstLine(result)}`);
  }
  return parsePullRequest(result.stdout);
}

async function checkRepository(state, pr) {
  const origin = await runOk(state, 'git remote get-url', git('remote', 'get-url', 'origin'));
  const slug = repoSlug(pr.url);
  if (slug === null || slug !== repoSlug(origin.stdout)) fail(`PR ${pr.url} is not in this checkout's repository`);
}

// Fetches the base tip and the PR head into the private refs and returns the fetched head.
async function fetchOnce(state, pr) {
  const p = state.prefix;
  await runOk(
    state,
    'git fetch',
    git(
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      '--refmap=',
      '--quiet',
      'origin',
      `+refs/heads/${pr.baseRefName}:${p}/base`,
      `+refs/pull/${pr.number}/head:${p}/head`,
    ),
  );
  return (await runOk(state, 'git rev-parse', git('rev-parse', `${p}/head`))).stdout.trim();
}

// The PR whose head the private refs hold: read again and fetched once more when the head moved.
async function fetchHead(state, pr) {
  if ((await fetchOnce(state, pr)) === pr.headRefOid) return pr;
  const again = await readPullRequest(state);
  state.number = again.number;
  if ((await fetchOnce(state, again)) === again.headRefOid) return again;
  return fail(MOVED);
}

async function inScope(state) {
  const p = state.prefix;
  const diff = await runOk(state, 'git diff', git('diff', '--name-only', `${p}/base...${p}/head`));
  return diff.stdout.split('\n').some((path) => path.startsWith(CHANGES));
}

// The full sha of the record's commit.
async function resolveReviewed(state, body) {
  const record = parseRecord(body);
  if ('error' in record) return fail(record.error);
  const result = await run(state, 'git rev-parse', git('rev-parse', '--verify', `${record.sha}^{commit}`));
  if (result.code === 0) return result.stdout.trim();
  if (result.stderr.includes('ambiguous')) fail(`reviewed commit ${record.sha} is ambiguous; write the full sha`);
  return fail(`reviewed commit ${record.sha} not found`);
}

// Whether `a` is an ancestor of `b`; any exit other than 0 or 1 fails.
async function isAncestor(state, a, b) {
  const result = await run(state, 'git merge-base', git('merge-base', '--is-ancestor', a, b));
  if (result.code === 0 || result.code === 1) return result.code === 0;
  return fail(`git merge-base failed: ${firstLine(result)}`);
}

function parseLog(stdout) {
  return stdout
    .split('\0')
    .slice(1)
    .map((chunk) => {
      const [header, ...rest] = chunk.split('\n');
      const tab = header.indexOf('\t');
      const ids = (tab === -1 ? header : header.slice(0, tab)).split(' ').filter((id) => id !== '');
      const subject = tab === -1 ? '' : header.slice(tab + 1);
      return { sha: ids[0], parents: ids.slice(1), subject, files: rest.filter((line) => line !== '') };
    });
}

// Whether `git merge-tree --write-tree` of the merge's parents gives the merge's own tree.
async function cleanMerge(state, commit) {
  const [first, second] = commit.parents;
  const merged = await run(state, 'git merge-tree', git('merge-tree', '--write-tree', first, second));
  if (merged.code === 1) return false;
  if (merged.code === 129) fail('Git 2.38 or newer is needed (git merge-tree --write-tree)');
  if (merged.code !== 0) fail(`git merge-tree failed: ${firstLine(merged)}`);
  const tree = await runOk(state, 'git rev-parse', git('rev-parse', `${commit.sha}^{tree}`));
  return merged.stdout.split('\n')[0].trim() === tree.stdout.trim();
}

async function exempt(state, commit) {
  if (commit.parents.length === 1) return commit.files.every((path) => path.startsWith(CHANGES));
  if (commit.parents.length !== 2) return false;
  if (!(await isAncestor(state, commit.parents[1], `${state.prefix}/base`))) return false;
  return cleanMerge(state, commit);
}

async function checkCommits(state, reviewed) {
  const p = state.prefix;
  const log = await runOk(
    state,
    'git log',
    git(
      'log',
      '--reverse',
      '--topo-order',
      '--no-renames',
      '--name-only',
      '--format=%x00%H %P%x09%s',
      `${p}/head`,
      `^${reviewed}`,
      `^${p}/base`,
    ),
  );
  for (const commit of parseLog(log.stdout)) {
    if (!(await exempt(state, commit))) {
      fail(`commit ${commit.sha.slice(0, 7)} "${commit.subject}" after the reviewed head is not covered`);
    }
  }
}

// The check in design D0 order; a failure throws a `CheckFailure`.
async function check(state) {
  await sweep(state);
  const read = await readPullRequest(state);
  state.number = read.number;
  await checkRepository(state, read);
  state.prefix = `${REF_ROOT}${read.number}-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const pr = await fetchHead(state, read);
  if (!(await inScope(state))) return { ok: true, notice: 'not a Superspec PR' };
  if (state.input.ciDraftPass && pr.isDraft) return { ok: true, notice: 'draft PR; checked again when marked ready' };
  const reviewed = await resolveReviewed(state, pr.body);
  if (!(await isAncestor(state, reviewed, `${state.prefix}/head`))) {
    fail(`reviewed commit ${reviewed.slice(0, 7)} is not on the PR head`);
  }
  await checkCommits(state, reviewed);
  return { ok: true };
}

// Deletes the run's private refs in parallel, each within its own 500 ms after the check's end.
async function removeRefs(state, prefix) {
  const now = state.input.now ?? Date.now;
  const timeoutMs = Math.max(1, Math.min(CLEANUP_MS, state.input.deadline + CLEANUP_AFTER_DEADLINE_MS - now()));
  await Promise.allSettled(
    ['base', 'head'].map((name) => state.input.runner(git('update-ref', '-d', `${prefix}/${name}`), timeoutMs)),
  );
}

/**
 * Whether the PR's `Head review:` line covers its head (design D0). A pass may carry a notice (not a
 * Superspec PR; a draft with `ciDraftPass`); a failure text starts `head-review: ` and ends with
 * `RECOVERY(n)`, or `RECOVERY_NO_PR` while the PR number is unknown. The private refs are deleted once
 * the result is fixed, even after a timeout.
 */
export async function checkHeadReview(input) {
  const state = { input, number: null, prefix: null };
  let result;
  try {
    result = await check(state);
  } catch (error) {
    const text = error instanceof CheckFailure ? error.message : `unexpected error: ${String(error)}`;
    const recovery = state.number === null ? RECOVERY_NO_PR : RECOVERY(state.number);
    result = { ok: false, text: `${HEAD_REVIEW}: ${text}\n${recovery}` };
  }
  if (state.prefix !== null) await removeRefs(state, state.prefix);
  return result;
}

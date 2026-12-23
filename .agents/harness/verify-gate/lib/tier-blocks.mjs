// Generated from modules/verify-gate/src/verify-gate/lib/tier-blocks.mts by scripts/build.mts. Do not edit.
// What a tiered hook run tells the agent, and the block ledger entry it is charged with. One turn end
// makes at most one entry, which names every failure that still had attempts left, so a failure keeps
// its own count while the session cap counts turns.
import { createHash, randomUUID } from 'node:crypto';
import { CONTENDED, failureKey, MANUAL, SESSION_BLOCKS, withLedger } from './gate.mjs';
import { failureDetail } from './tiers.mjs';

/** `charged` holds the keys of the new entry `id`; `limit` is set when nothing could be charged. */

/** One reported failure: a command, or the synthetic key of an incomplete run. */

/** A failure's identity: its command id and the normalized details the single-command form uses. */
export const outcomeKey = (o, repoRoot) =>
  createHash('sha256')
    .update(`${o.id}\0${failureKey(o.failure, repoRoot)}`)
    .digest('hex');

export const failingOf = (outcomes, repoRoot) =>
  outcomes.filter((o) => o.state === 'failed').map((o) => ({ key: outcomeKey(o, repoRoot), label: o.id }));

/** Charges every key that has attempts left, together as one entry. */
export async function chargeFailures(keys, dir, lock, max) {
  const charge = await withLedger(lock, dir, ({ charges }) => {
    const count = (key) => charges.filter((c) => (c.keys ?? [c.key]).includes(key)).length;
    const counts = Object.fromEntries(keys.map((key) => [key, count(key)]));
    const charged = keys.filter((key) => counts[key] < max);
    if (!charged.length) return { value: { charged, counts, limit: max } };
    if (charges.length >= SESSION_BLOCKS) return { value: { charged: [], counts, limit: SESSION_BLOCKS } };
    const id = randomUUID();
    charges.push({ id, key: charged[0], keys: charged, confirmed: false });
    for (const key of charged) counts[key] += 1;
    return { write: true, value: { id, charged, counts } };
  });
  return charge ?? { charged: [], counts: {}, limit: max, busy: true };
}

// ---- texts --------------------------------------------------------------------------------------

const failureText = (o) => {
  const output = o.tail && o.failure?.exitKind !== 'spawn-error' ? `\n\n${o.tail}` : '';
  return `${o.id}: ${failureDetail(o)}.${output}`;
};

/** Why the run is incomplete, if it is, then every failure in declaration order. */
export const bodyOf = (r) => {
  const failures = r.outcomes.filter((o) => o.state === 'failed').map(failureText);
  return (r.status === 'incomplete' ? [r.diagnostic, ...failures] : failures).join('\n\n');
};

// A superseded result asks for nothing, so a timeout leaves out how to retry.
const staleBody = (r) => (r.cause === 'deadline' ? 'Verification timed out.' : bodyOf(r));

/** The notice of a run that proves nothing and is nobody's failure, or null for every other result. */
export function neutralNotice(r) {
  if (r.cause === 'contended') return { context: CONTENDED };
  return r.cause === 'aborted' || r.cause === 'unstable' ? { context: `verify: ${r.diagnostic}` } : null;
}

export const tickNotice = (ticked, label, r) => ({
  context: `verify: a task was ticked while verification fails. Ticked: ${ticked}. ${label} failed: ${bodyOf(r)}`,
});

export function unchargedNotice(label, background, r) {
  const why =
    background > 0
      ? `while ${background} subagent(s) still run; verification runs again at the next turn end.`
      : ', but this agent edited no files, so this turn end is not blocked.';
  return { context: `verify: ${label} fails${background > 0 ? ' ' : ''}${why} ${bodyOf(r)}` };
}

/** The block of a charged turn end, or the notice when nothing could be charged. */
export function chargedResult(r, failing, charge, max, settle) {
  const { label, key } = failing.find((f) => charge.charged.includes(f.key)) ?? failing[0];
  const failed = `${label} failed: ${bodyOf(r)}`;
  const stale = `verify: the check at the end of the previous turn failed and was not counted; the next turn end checks again. ${label} failed: ${staleBody(r)}`;
  if (charge.busy)
    return {
      context: `verify: ${label} failed, and the block counter was busy, so this turn end is not blocked. ${MANUAL}\n\n${failed}`,
      stale,
    };
  const { id } = charge;
  if (!id)
    return { context: `verify: still failing after ${charge.limit} blocks; continuing. ${MANUAL}\n\n${failed}`, stale };
  return {
    block: `verify: ${label} failed (attempt ${charge.counts[key]} of ${max}). Fix the failure before ending the turn: ${bodyOf(r)}`,
    stale,
    ack: () => settle.ack(id),
    release: () => settle.release(id),
  };
}

const CAUSE_TRACES = {
  aborted: 'aborted',
  contended: 'contended',
  unstable: 'unstable',
  deadline: 'timeout',
  base: 'input',
  path: 'input',
  state: 'input',
};

/** The local trace name of a result. */
export const traceOf = (r) => {
  if (r.cause) return CAUSE_TRACES[r.cause];
  return r.status === 'skipped' ? 'no-change' : 'ran';
};

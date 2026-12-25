// Generated from modules/hook-runtime/src/hook-runtime/lib/reports.mts by scripts/build.mts. Do not edit.
// The live reports of one dispatch, trimmed for sending (design D3a): reports whose deadline has
// passed are left out, and merged records beyond the cap are dropped from the end.

export const MAX_MERGED_RECORDS = 32;

/** The records and earliest deadline to send, or null when no report is still live. */
export function liveReports(reports, now) {
  const live = reports.filter((r) => r.deadlineAt > now);
  if (!live.length) return null;
  return {
    records: live.flatMap((r) => r.records).slice(0, MAX_MERGED_RECORDS),
    deadlineAt: Math.min(...live.map((r) => r.deadlineAt)),
  };
}

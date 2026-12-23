// Generated from modules/hook-runtime/src/hook-runtime/lib/send-budget.mts by scripts/build.mts. Do not edit.
// The test send budget (design D3): a positive integer of milliseconds in AGENT_HARNESS_SEND_BUDGET_MS
// replaces a send window; anything else keeps the caller's fallback. Read per call, never at module
// load, so an in-process OpenCode test that sets `process.env` sees the new value.
export function sendBudgetMs(env, fallback) {
  const value = Number(env.AGENT_HARNESS_SEND_BUDGET_MS);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

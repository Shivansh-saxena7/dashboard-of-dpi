// Background run for a pg_cron-called function (2026-12-07 draft, used by backup-to-google-sheets).
//
// Why: pg_cron calls the function through pg_net with a 30 s timeout. A run that takes longer (the Sheets backup
// takes 18-29 s and is growing) is cut when pg_net hangs up, before it can write its result row or the heartbeat, so
// a failure leaves no trace (7 Dec). Here the function answers 202 at once and does the work in the background:
//   1. a STARTED row in the run log, before any work
//   2. the work; one retry after a short wait if it fails
//   3. the SAME row updated to its final status (SUCCESS / PARTIAL_FAILURE / FAILED + error, finished_at)
//   4. the heartbeat, only when the run really succeeded
// Every step is best-effort and never hides the others: if the STARTED row cannot be written (e.g. the run-log SQL is
// not applied yet), the final row is inserted at the end exactly as before.
// Pure: every database/clock call is passed in, so it is tested with node (no Deno, no network).

export type RunOutcome = { status: "SUCCESS" | "PARTIAL_FAILURE" | "FAILED"; fields: Record<string, unknown>; error?: string };

export interface RunDeps {
  insertStarted: () => Promise<string | null>; // run-log row id, or null if it could not be written
  finish: (id: string | null, outcome: RunOutcome) => Promise<void>; // update that row, or insert a final row if id is null
  heartbeat: () => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  log: (msg: string) => void;
}

export const RETRY_WAIT_MS = 20000;

export async function runInBackground(work: () => Promise<RunOutcome>, deps: RunDeps, retries = 1): Promise<RunOutcome> {
  let id: string | null = null;
  try {
    id = await deps.insertStarted();
  } catch (e) {
    deps.log(`run-log STARTED row failed: ${(e as Error)?.message ?? e}`);
  }
  let outcome: RunOutcome = { status: "FAILED", fields: {}, error: "not run" };
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      outcome = await work();
    } catch (e) {
      outcome = { status: "FAILED", fields: {}, error: String((e as Error)?.message ?? e).slice(0, 1000) };
    }
    if (outcome.status !== "FAILED") break;
    if (attempt < retries) {
      deps.log(`attempt ${attempt + 1} failed (${outcome.error}); retrying`);
      await deps.sleep(RETRY_WAIT_MS);
    }
  }
  try {
    await deps.finish(id, outcome);
  } catch (e) {
    deps.log(`run-log final row failed: ${(e as Error)?.message ?? e}`);
  }
  if (outcome.status !== "FAILED") {
    try {
      await deps.heartbeat();
    } catch (e) {
      deps.log(`heartbeat failed: ${(e as Error)?.message ?? e}`);
    }
  }
  return outcome;
}

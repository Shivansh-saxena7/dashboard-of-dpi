// Logged run for a pg_cron-called function (2026-12-07, used by backup-to-google-sheets). Synchronous: the caller
// awaits it and answers after the work is done (pg_net timeout for this call is 100 s, the function's limit 150 s).
//   1. a STARTED row in the run log, before any work
//   2. the work; ONE retry after a short wait, only if the first try was quick enough to fit in the time budget
//   3. the SAME row updated to its final status (SUCCESS / PARTIAL_FAILURE / FAILED + error) with finished_at
//   4. the heartbeat, only on SUCCESS
// Every step is best-effort and never hides the others: if the STARTED row cannot be written, the final row is
// inserted at the end exactly as before. Pure: database/clock calls are passed in, so it is tested with node.

export type RunOutcome = { status: "SUCCESS" | "PARTIAL_FAILURE" | "FAILED"; fields: Record<string, unknown>; error?: string };

export interface RunDeps {
  insertStarted: () => Promise<string | null>;
  finish: (id: string | null, outcome: RunOutcome) => Promise<void>;
  heartbeat: () => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (msg: string) => void;
}

export const RETRY_WAIT_MS = 5000;
// Retry only if the first try took less than this: 45 s + 5 s wait + a ~30 s retry stays under the 100 s timeout.
export const RETRY_ONLY_IF_UNDER_MS = 45000;

export async function runLogged(work: () => Promise<RunOutcome>, deps: RunDeps): Promise<RunOutcome> {
  let id: string | null = null;
  try {
    id = await deps.insertStarted();
  } catch (e) {
    deps.log(`run-log STARTED row failed: ${(e as Error)?.message ?? e}`);
  }
  const attempt = async (): Promise<RunOutcome> => {
    try {
      return await work();
    } catch (e) {
      return { status: "FAILED", fields: {}, error: String((e as Error)?.message ?? e).slice(0, 1000) };
    }
  };
  const t0 = deps.now();
  let outcome = await attempt();
  if (outcome.status === "FAILED") {
    if (deps.now() - t0 < RETRY_ONLY_IF_UNDER_MS) {
      deps.log(`attempt 1 failed (${outcome.error}); retrying once`);
      await deps.sleep(RETRY_WAIT_MS);
      outcome = await attempt();
    } else {
      deps.log(`attempt 1 failed after ${deps.now() - t0} ms; no time left to retry`);
    }
  }
  try {
    await deps.finish(id, outcome);
  } catch (e) {
    deps.log(`run-log final row failed: ${(e as Error)?.message ?? e}`);
  }
  if (outcome.status === "SUCCESS") {
    try {
      await deps.heartbeat();
    } catch (e) {
      deps.log(`heartbeat failed: ${(e as Error)?.message ?? e}`);
    }
  }
  return outcome;
}

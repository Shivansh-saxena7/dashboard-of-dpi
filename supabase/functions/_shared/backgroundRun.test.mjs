// node supabase/functions/_shared/backgroundRun.test.mjs  (node 22.6+ strips the .ts types)
import assert from "node:assert/strict";
import { runInBackground } from "./backgroundRun.ts";

function fakeDeps(opts = {}) {
  const ev = [];
  return {
    ev,
    deps: {
      insertStarted: async () => { ev.push("started"); if (opts.noStarted) throw new Error("status check"); return "row1"; },
      finish: async (id, o) => { ev.push(`finish:${id}:${o.status}${o.error ? ":" + o.error : ""}`); if (opts.finishFails) throw new Error("db down"); },
      heartbeat: async () => { ev.push("heartbeat"); },
      sleep: async (ms) => { ev.push(`sleep:${ms}`); },
      log: () => {}
    }
  };
}
let n = 0;
const ok = { status: "SUCCESS", fields: { tabs_written: 3 } };

{ const { ev, deps } = fakeDeps(); const o = await runInBackground(async () => ok, deps);
  assert.equal(o.status, "SUCCESS"); assert.deepEqual(ev, ["started", "finish:row1:SUCCESS", "heartbeat"]); n++; }
{ const { ev, deps } = fakeDeps(); let i = 0; const o = await runInBackground(async () => (i++ === 0 ? { status: "FAILED", fields: {}, error: "sheets 503" } : ok), deps);
  assert.equal(o.status, "SUCCESS"); assert.deepEqual(ev, ["started", "sleep:20000", "finish:row1:SUCCESS", "heartbeat"]); n++; }
{ const { ev, deps } = fakeDeps(); const o = await runInBackground(async () => { throw new Error("token exchange failed"); }, deps);
  assert.equal(o.status, "FAILED"); assert.deepEqual(ev, ["started", "sleep:20000", "finish:row1:FAILED:token exchange failed"]); n++; } // no heartbeat
{ const { ev, deps } = fakeDeps({ noStarted: true }); await runInBackground(async () => ok, deps);
  assert.deepEqual(ev, ["started", "finish:null:SUCCESS", "heartbeat"]); n++; } // before the SQL: final row inserted the old way
{ const { ev, deps } = fakeDeps({ finishFails: true }); await runInBackground(async () => ({ status: "PARTIAL_FAILURE", fields: {} }), deps);
  assert.deepEqual(ev, ["started", "finish:row1:PARTIAL_FAILURE", "heartbeat"]); n++; } // a failed log write never hides the heartbeat
console.log(`backgroundRun: PASS ${n}`);

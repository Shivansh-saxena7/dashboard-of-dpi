// node supabase/functions/_shared/loggedRun.test.mjs  (node 22.6+ strips the .ts types)
import assert from "node:assert/strict";
import { runLogged } from "./loggedRun.ts";

function fakeDeps(opts = {}) {
  const ev = [];
  let t = 0;
  return {
    ev,
    tick: (ms) => (t += ms),
    deps: {
      insertStarted: async () => { ev.push("started"); if (opts.noStarted) throw new Error("status check"); return "row1"; },
      finish: async (id, o) => { ev.push(`finish:${id}:${o.status}${o.error ? ":" + o.error : ""}`); if (opts.finishFails) throw new Error("db down"); },
      heartbeat: async () => { ev.push("heartbeat"); },
      sleep: async (ms) => { ev.push(`sleep:${ms}`); },
      now: () => t,
      log: () => {}
    }
  };
}
let n = 0;
const ok = { status: "SUCCESS", fields: { tabs_written: 3 } };
const fail = (e) => ({ status: "FAILED", fields: {}, error: e });

{ const { ev, deps } = fakeDeps(); const o = await runLogged(async () => ok, deps);
  assert.equal(o.status, "SUCCESS"); assert.deepEqual(ev, ["started", "finish:row1:SUCCESS", "heartbeat"]); n++; }
{ const { ev, deps } = fakeDeps(); let i = 0; const o = await runLogged(async () => (i++ === 0 ? fail("sheets 503") : ok), deps);
  assert.equal(o.status, "SUCCESS"); assert.deepEqual(ev, ["started", "sleep:5000", "finish:row1:SUCCESS", "heartbeat"]); n++; }
{ const { ev, deps } = fakeDeps(); const o = await runLogged(async () => { throw new Error("token exchange failed"); }, deps);
  assert.equal(o.status, "FAILED"); assert.deepEqual(ev, ["started", "sleep:5000", "finish:row1:FAILED:token exchange failed"]); n++; } // one retry, no heartbeat
{ const { ev, deps, tick } = fakeDeps(); let i = 0; const o = await runLogged(async () => { i++; tick(50000); return fail("slow fail"); }, deps);
  assert.equal(i, 1); assert.equal(o.status, "FAILED"); assert.deepEqual(ev, ["started", "finish:row1:FAILED:slow fail"]); n++; } // no time left: no retry
{ const { ev, deps } = fakeDeps(); await runLogged(async () => ({ status: "PARTIAL_FAILURE", fields: {} }), deps);
  assert.deepEqual(ev, ["started", "finish:row1:PARTIAL_FAILURE"]); n++; } // heartbeat only on SUCCESS
{ const { ev, deps } = fakeDeps({ noStarted: true }); await runLogged(async () => ok, deps);
  assert.deepEqual(ev, ["started", "finish:null:SUCCESS", "heartbeat"]); n++; } // STARTED failed: final row inserted
{ const { ev, deps } = fakeDeps({ finishFails: true }); await runLogged(async () => ok, deps);
  assert.deepEqual(ev, ["started", "finish:row1:SUCCESS", "heartbeat"]); n++; } // failed log write never hides the heartbeat
console.log(`loggedRun: PASS ${n}`);

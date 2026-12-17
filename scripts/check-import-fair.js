#!/usr/bin/env node
// Import fair order (2026-12-17): known answers for lib/importFairAssignment.ts and the import path in
// supabase/functions/_shared/distributeLeads.ts, run against a fake Supabase client (no network, no DB).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const cache = new Map();
function load(file) {
  const abs = path.resolve(file);
  if (cache.has(abs)) return cache.get(abs).exports;
  const { outputText } = ts.transpileModule(fs.readFileSync(abs, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const mod = { exports: {} };
  cache.set(abs, mod);
  const req = (p) => (p.startsWith(".") ? load(path.resolve(path.dirname(abs), p)) : require(p));
  new Function("module", "exports", "require", outputText)(mod, mod.exports, req);
  return mod.exports;
}
const F = load(path.join(root, "lib/importFairAssignment.ts"));
const D = load(path.join(root, "supabase/functions/_shared/distributeLeads.ts"));
const { calculateLeadAssignment } = load(path.join(root, "lib/calculateLeadAssignment.ts"));

const problems = [];
const quiet = console.log;
console.log = () => {}; // distributeLeadsBatch prints a summary per call
const norm = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : Array.isArray(v) ? v.map(norm) : v);
const eq = (name, got, want) => {
  if (JSON.stringify(norm(got)) !== JSON.stringify(norm(want))) problems.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const count = (arr) => arr.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
const T = (count, lastIso) => ({ count, lastAtMs: lastIso ? Date.parse(lastIso) : null });

// 1) Mode / kill switch: settings column wins, then env; anything else is off.
eq("mode default", F.importFairMode(undefined, undefined), "off");
eq("mode env", F.importFairMode(undefined, "shadow"), "shadow");
eq("mode settings wins", F.importFairMode("off", "on"), "off");
eq("mode junk", F.importFairMode("yes", "ON "), "on");
eq("mode junk both", F.importFairMode("yes", "1"), "off");
const NOW = Date.parse("2026-12-17T06:00:00Z"); // 11:30 IST
eq("IST day start", new Date(F.istDayStartMs(NOW)).toISOString(), "2026-12-16T18:30:00.000Z");
eq("IST day start just after midnight IST", new Date(F.istDayStartMs(Date.parse("2026-12-16T18:31:00Z"))).toISOString(), "2026-12-16T18:30:00.000Z");
eq("IST day start just before midnight IST", new Date(F.istDayStartMs(Date.parse("2026-12-16T18:29:00Z"))).toISOString(), "2026-12-15T18:30:00.000Z");
eq("one read covers 7 IST days", F.fairReadFromIso(NOW), "2026-12-10T18:30:00.000Z");
// Only today's rows count; the last time comes from the whole window.
eq("tally: today counts, yesterday only sets the last time", Object.fromEntries(F.tallyFreshLeads([{ employee_id: "a", assigned_at: "2026-12-16T12:00:00Z" }, { employee_id: "a", assigned_at: "2026-12-17T04:00:00Z" }, { employee_id: "b", assigned_at: "2026-12-16T12:00:00Z" }, { employee_id: null, assigned_at: null }], NOW)), { a: T(1, "2026-12-17T04:00:00Z"), b: T(0, "2026-12-16T12:00:00Z") });
// Day change: yesterday's 5 leads do not count at 00:01 IST today.
eq("day change resets the count", F.tallyFreshLeads(Array.from({ length: 5 }, () => ({ employee_id: "a", assigned_at: "2026-12-16T18:20:00Z" })), Date.parse("2026-12-16T18:31:00Z")).get("a").count, 0);

// 2) The rule: floor(N/P) each; the rest to the fewest this month; ties -> oldest last, then id.
const ten = ["e01", "e02", "e03", "e04", "e05", "e06", "e07", "e08", "e09", "e10"];
const seven = ten.slice(0, 7);
eq("10 leads / 10 people", count(F.planFairImport(10, ten, new Map())), Object.fromEntries(ten.map((id) => [id, 1])));
// month7 = TODAY's fresh counts (name kept from v1).
const month7 = new Map([["e01", T(9, "2026-12-16T05:00:00Z")], ["e02", T(3, "2026-12-16T05:00:00Z")], ["e03", T(8, "2026-12-16T05:00:00Z")], ["e04", T(2, "2026-12-16T05:00:00Z")], ["e05", T(7, "2026-12-16T05:00:00Z")], ["e06", T(4, "2026-12-16T05:00:00Z")], ["e07", T(6, "2026-12-16T05:00:00Z")]]);
eq("10 leads / 7 people", count(F.planFairImport(10, seven, month7)), { e01: 1, e02: 2, e03: 1, e04: 2, e05: 1, e06: 2, e07: 1 });
eq("3 leads / 7 people", F.planFairImport(3, seven, month7).sort(), ["e02", "e04", "e06"]);
const tie = new Map([["e01", T(2, "2026-12-16T05:00:00Z")], ["e02", T(2, "2026-12-10T05:00:00Z")], ["e03", T(2, "2026-12-16T05:00:00Z")], ["e04", T(5, "2026-12-01T05:00:00Z")]]);
eq("tie -> oldest last fresh lead, then id", F.planFairImport(3, ["e01", "e02", "e03", "e04"], tie), ["e02", "e01", "e03"]);
eq("nobody this month counts as oldest", F.planFairImport(1, ["e01", "e09"], new Map([["e01", T(0, null)], ["e09", T(0, null)]])), ["e01"]);
eq("no fresh lead this month beats an old one", F.planFairImport(1, ["e01", "e09"], new Map([["e01", T(1, "2026-12-02T05:00:00Z")]])), ["e09"]);
eq("empty pool", F.planFairImport(3, [], new Map()), []);
// Someone already got 2 today: the left-over lead goes to the others.
eq("got 2 today -> remainder to others", count(F.planFairImport(4, ["e01", "e02", "e03"], new Map([["e01", T(2, "2026-12-17T04:00:00Z")], ["e02", T(0, "2026-12-16T04:00:00Z")], ["e03", T(0, "2026-12-15T04:00:00Z")]]))), { e01: 1, e02: 1, e03: 2 });
// New employee (no fresh lead this month, none in 7 days): with everyone at 0 today, no catch-up for a month of
// nothing. Over a whole day of imports they end up level with the rest (they only win an exact tie, as the oldest).
{
  const tallies = new Map([["e01", T(0, "2026-12-16T09:00:00Z")], ["e02", T(0, "2026-12-16T10:00:00Z")], ["e03", T(0, "2026-12-16T11:00:00Z")], ["new", T(0, null)]]);
  const day = [];
  for (const n of [3, 5, 2, 6]) {
    const got = F.planFairImport(n, ["e01", "e02", "e03", "new"], tallies);
    for (const id of got) {
      const t = tallies.get(id);
      t.count += 1;
      t.lastAtMs = Date.parse("2026-12-17T05:00:00Z") + day.length;
      day.push(id);
    }
  }
  const per = count(day);
  eq("new employee: 16 leads over 4 people in a day = 4 each", per, { e01: 4, e02: 4, e03: 4, new: 4 });
  eq("new employee: first import, exact tie -> oldest (never) first, no more than one", count(day.slice(0, 3)), { new: 1, e01: 1, e02: 1 });
}

// 3) The import path with a fake Supabase client.
function fakeDb(opts = {}) {
  const calls = [];
  const anomalies = [];
  const owners = new Map();
  const db = {
    calls,
    anomalies,
    owners,
    rpc: async (name, args) => {
      calls.push(args);
      if (opts.refuse && opts.refuse.has(args.p_lead_id)) return { error: null }; // sibling guard: returns normally, lead stays unassigned
      if (opts.failRpc && opts.failRpc.has(args.p_lead_id)) return { error: { message: "already assigned (concurrent assignment?)" } };
      owners.set(args.p_lead_id, args.p_employee_id);
      return { error: null };
    },
    from: (table) => {
      const q = {
        _t: table,
        select: () => q, eq: () => q, is: () => q, gte: () => q, not: () => q, order: () => q, abortSignal: () => q, upsert: async () => ({ error: null }),
        in: (_c, ids) => ((q._ids = ids), q),
        limit: async () => ({ data: (q._ids || []).map((id) => ({ id, current_owner_id: owners.get(id) || null })), error: null }),
        insert: async (row) => (anomalies.push(row), { error: null }),
        range: async () => {
          if (opts.countHang) return new Promise(() => {});
          if (opts.countError) return { data: null, error: { message: "fake count failure" } };
          return { data: opts.history || [], error: null };
        }
      };
      return q;
    }
  };
  return db;
}
const pool7 = seven.map((id) => ({ id }));
const leads = (n, project = "P") => Array.from({ length: n }, (_, i) => ({ id: `L${String(i + 1).padStart(2, "0")}`, project }));
const settings = { round_robin_pointer_employee_id: "e03", restricted_pool_pointer_employee_id: "e05" };
const history = [];
for (const [id, t] of month7) for (let i = 0; i < t.count; i++) history.push({ employee_id: id, assigned_at: "2026-12-17T04:00:00Z" });
history.push({ employee_id: "e04", assigned_at: "2026-12-13T05:00:00Z" }); // older rows only set the last time
const byEmp = (calls) => count(calls.map((c) => c.p_employee_id));
const seq = (calls) => calls.map((c) => `${c.p_lead_id}>${c.p_employee_id}>${c.p_next_pointer_employee_id}`);
const run = async (fair, opts = {}, n = 10, extra = {}) => {
  const db = fakeDb({ history, ...opts });
  const r = await D.distributeLeadsBatch(db, extra.leads || leads(n), extra.settings || settings, extra.rules || [], extra.pool || pool7, {}, extra.excluded || [], extra.exclusions || [], [], fair);
  return { db, r };
};
const prep = async (mode, opts = {}, pool = seven) => {
  const db = fakeDb({ history, ...opts });
  const r = await D.prepareImportFairness(db, { import_fair_mode: mode }, pool, Date.parse("2026-12-17T06:00:00Z"));
  return { db, r };
};

(async () => {
  // Kill switch off (and no fair object) = exactly the old calls, pointer included.
  const old = await run(null);
  const offPrep = await prep("off");
  eq("off: no read, no log", [offPrep.r.mode, offPrep.db.anomalies.length], ["off", 0]);
  const off = await run(offPrep.r);
  eq("off = old, call for call", seq(off.db.calls), seq(old.db.calls));
  eq("off: no anomaly rows", off.db.anomalies.length, 0);

  // On: 10 leads / 7 -> 1 each, the 3 extra to the fewest this month; pointers never move.
  const onPrep = await prep("on");
  eq("on: tallies read", onPrep.r.mode, "on");
  const on = await run(onPrep.r);
  eq("on 10/7", byEmp(on.db.calls), { e04: 2, e02: 2, e06: 2, e07: 1, e05: 1, e03: 1, e01: 1 });
  eq("on: global pointer untouched", Array.from(new Set(on.db.calls.map((c) => c.p_next_pointer_employee_id))), ["e03"]);
  eq("on: restricted pointer untouched", Array.from(new Set(on.db.calls.map((c) => c.p_next_restricted_pool_pointer_employee_id))), ["e05"]);
  eq("on: summary", on.r.distributionSummary, byEmp(on.db.calls));
  eq("on: one info row", on.db.anomalies.map((a) => a.source), ["import_fair_on"]);
  eq("on 3/7", byEmp((await run(onPrep.r, {}, 3)).db.calls), { e04: 1, e02: 1, e06: 1 });

  // Pointer not in this import's pool: the old rule restarts at the lowest id (e01); the new one does not care.
  const gone = { ...settings, round_robin_pointer_employee_id: "zz-not-in-pool" };
  eq("old: missing pointer restarts at the lowest id", (await run(null, {}, 1, { settings: gone })).db.calls[0].p_employee_id, "e01");
  eq("on: missing pointer, still the fewest this month", (await run(onPrep.r, {}, 1, { settings: gone })).db.calls[0].p_employee_id, "e04");

  // Excluded employees never get one (pool narrowed exactly as before).
  const ex = await run(onPrep.r, {}, 10, { excluded: ["e04", "e02"] });
  eq("excluded never picked", ["e04", "e02"].filter((id) => byEmp(ex.db.calls)[id]), []);
  eq("excluded: 10 over 5", Object.values(byEmp(ex.db.calls)).sort(), [2, 2, 2, 2, 2]);

  // Project exclusion rule for this project is respected (candidates come from calculateLeadAssignment itself).
  const px = await run(onPrep.r, {}, 6, { exclusions: [{ project: "P", excluded_employee_id: "e04" }] });
  eq("project exclusion respected", byEmp(px.db.calls).e04 || 0, 0);
  // Project-rule leads go exactly where they went before.
  const rules = [{ project: "R", assigned_employee_id: "e07", employee_is_active: true }];
  const mixed = [{ id: "L01", project: "R" }, { id: "L02", project: "P" }];
  eq("project rule unchanged", (await run(onPrep.r, {}, 0, { leads: mixed, rules })).db.calls[0].p_employee_id, "e07");

  // Sibling guard refuses one: the lead stays unassigned, the count/summary say so, nothing is given twice.
  const refused = await run(onPrep.r, { refuse: new Set(["L01"]) }, 7);
  eq("guard refuse: count", refused.r.assignedCount, 6);
  eq("guard refuse: summary total", Object.values(refused.r.distributionSummary).reduce((a, b) => a + b, 0), 6);
  eq("guard refuse: diagnostics", refused.r.diagnostics.filter((d) => d.action === "REFUSED_BY_GUARD").length, 1);
  eq("guard refuse: each lead once", new Set(refused.db.calls.map((c) => c.p_lead_id)).size, refused.db.calls.length);
  // A concurrent import got the lead first: reported as failed, not counted, never assigned twice.
  const raced = await run(onPrep.r, { failRpc: new Set(["L02"]) }, 3);
  eq("concurrent: not counted", [raced.r.assignedCount, raced.r.diagnostics.filter((d) => d.action === "ASSIGN_FAILED").length], [2, 1]);

  // Count read fails / hangs -> "off" for the whole import (old round robin), one warning row, import completes.
  const failPrep = await prep("on", { countError: true });
  eq("count fail -> off", [failPrep.r.mode, failPrep.db.anomalies.map((a) => a.source)], ["off", ["import_fair_fallback"]]);
  eq("count fail -> old calls", seq((await run(failPrep.r)).db.calls), seq(old.db.calls));
  const t0 = Date.now();
  const hangPrep = await prep("on", { countHang: true });
  const waited = Date.now() - t0;
  eq("count timeout -> off", hangPrep.r.mode, "off");
  if (waited > D.IMPORT_FAIR_COUNT_TIMEOUT_MS + 1500) problems.push(`count timeout took ${waited} ms`);

  // Shadow: assignment is the old one call for call; one row records what the new rule would have done.
  const shPrep = await prep("shadow");
  const sh = await run(shPrep.r);
  eq("shadow = old calls", seq(sh.db.calls), seq(old.db.calls));
  eq("shadow = old summary", sh.r.distributionSummary, old.r.distributionSummary);
  eq("shadow row", sh.db.anomalies.map((a) => [a.source, a.severity]), [["import_fair_shadow", "info"]]);
  eq("shadow: would give", sh.db.anomalies[0].context.fair, { e04: 2, e02: 2, e06: 2, e07: 1, e05: 1, e03: 1, e01: 1 });

  // Static wiring: import passes the fair object; retry-lead-distribution and recycle stay on the old call.
  const imp = fs.readFileSync(path.join(root, "supabase/functions/import-leads-csv/index.ts"), "utf8");
  if (!imp.includes("prepareImportFairness(supabase, inputs.settings, poolIds)") || !/inputs\.employeeAllowlists,\s*fair\s*\)/.test(imp)) problems.push("import-leads-csv must pass the fair object");
  if (fs.readFileSync(path.join(root, "supabase/functions/retry-lead-distribution/index.ts"), "utf8").includes("prepareImportFairness")) problems.push("retry-lead-distribution stays on the old rule");
  if (fs.readFileSync(path.join(root, "supabase/functions/recycle-stale-leads/index.ts"), "utf8").includes("importFairAssignment")) problems.push("recycle sweep must not use the import fair rule");
  void calculateLeadAssignment;

  if (problems.length) {
    console.error("check-import-fair FAILED:");
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  quiet("check-import-fair: all known answers pass.");
})();

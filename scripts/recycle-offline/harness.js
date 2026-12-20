// Runs the REAL source of supabase/functions/recycle-stale-leads/index.ts against an in-memory database with a fixed
// clock. "old" = the source as it was live before recycle_reads_mode (v59, commit BASE); "current" = the file in this
// checkout, run in the mode the settings row says. "new", "ni-after" and "broken-*" = the old source with its reads
// patched in memory. No network, no database.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const { execFileSync } = require("child_process");
const { pick: pickCandidates } = require("./candidates");
const root = path.join(__dirname, "..", "..");
const BASE = "fd52b2c";
const baseSource = () => execFileSync("git", ["show", `${BASE}:supabase/functions/recycle-stale-leads/index.ts`], { cwd: root, encoding: "utf8", maxBuffer: 1e7 }).replace(/\r\n/g, "\n");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

const clock = { now: 0 };
class FixedDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(clock.now); }
  static now() { return clock.now; }
}

function between(s, from, to, what) {
  const i = s.indexOf(from);
  if (i < 0 || s.indexOf(from, i + 1) >= 0) throw new Error(`anchor not unique: ${what}`);
  const j = s.indexOf(to, i);
  if (j < 0) throw new Error(`end anchor missing: ${what}`);
  return [i, j];
}

const LEADS_READ = "    const { data: leads, error: leadsError } = await fetchAllRows(";
const NI_FROM = "    const { data: notInterestedRows, error: notInterestedError } = await fetchAllRows(";
const NI_TO = "    const notInterestedAssignedAtByLead = new Map";
const PREV_FROM = "    const { data: endedHistoryRows, error: endedHistoryError } = await fetchAllRows(";
const PREV_TO = "    const prevOwnerFallbacks:";
const SLA_FROM = "      const unjunkedAtMs = ";
const SLA_END = '      const slaStatus = holdMode === "enforce" ? slaStatusHeld : slaStatusPlain;\n';

// variant: "old" | "new" | "ni-after" (the first idea for #4: JUNK filter but leads read first) | "broken-*" (the
// comparison must notice these)
function source(variant) {
  if (variant === "current") {
    const cur = read("supabase/functions/recycle-stale-leads/index.ts");
    const end = "        statusByLead.get(lead.id) ?? statusOf(lead, activeHistory, notInterestedAssignedAtByLead);\n";
    const [k] = between(cur, end, "\n", "status in the loop");
    return cur.slice(0, k + end.length) + "      (globalThis as any).__trace?.(lead.id, notInterestedCount, slaStatus, slaStatusHeld);\n" + cur.slice(k + end.length);
  }
  let s = baseSource();
  const [a] = between(s, SLA_FROM, SLA_END, "status block");
  const slaBlock = s.slice(a, s.indexOf(SLA_END) + SLA_END.length);
  if (variant !== "old") {
    s = `import { readNotInterestedRows, readPreviousOwners, OWNER_PICK_STATUSES } from "../../../lib/recycleSweepReads.ts";\n${s}`;
    // #4
    let [i, j] = between(s, NI_FROM, NI_TO, "NOT_INTERESTED read");
    const block = s.slice(i, j);
    const check = block.slice(block.indexOf("    if (notInterestedError)"));
    const niRead = `    const { data: notInterestedRows, error: notInterestedError } = await readNotInterestedRows(supabase);\n${check}`;
    if (variant === "ni-after") s = s.slice(0, i) + niRead + s.slice(j);
    else {
      s = s.slice(0, i) + s.slice(j);
      [i] = between(s, LEADS_READ, ";", "leads read");
      s = s.slice(0, i) + niRead + s.slice(i);
    }
    // #3: the same status code, run once before the loop, gives the leads that may get a new owner
    [i, j] = between(s, PREV_FROM, PREV_TO, "previous owners read");
    const failed = s.slice(i, j);
    const anomaly = failed.slice(failed.indexOf("    if (endedHistoryError) {"), failed.indexOf("    } else {"));
    const limit = variant === "broken-prev" ? ".slice(0, 0)" : "";
    s = s.slice(0, i) + `
    const maybeMoved = ((leads || []) as any[]).filter((lead: any) => {
      const activeHistory = lead.lead_history[0];
      if (!activeHistory) return false;
${slaBlock}
      return OWNER_PICK_STATUSES.has(slaStatus);
    }).map((lead: any) => lead.id)${limit};
    const prevRead = await readPreviousOwners(supabase, maybeMoved, new Map((leads || []).map((l: any) => [l.id, l.lead_history[0]?.assigned_at])), shiftStartedEmployeeIds.size > 0);
    const endedHistoryError = prevRead.error;
${anomaly}    } else {
      previousOwnersByLead = prevRead.owners;
    }
` + s.slice(j);
  }
  if (variant === "broken-ni") s = s.replace("list.push(new Date(row.assigned_at).getTime());", "if (list.length < 1) list.push(new Date(row.assigned_at).getTime());");
  // trace in the loop only: count and status of every lead
  const at = s.lastIndexOf(SLA_END) + SLA_END.length;
  return s.slice(0, at) + "      (globalThis as any).__trace?.(lead.id, notInterestedCount, slaStatus, slaStatusHeld);\n" + s.slice(at);
}

const libCache = new Map();
let current = null;
function run(code, name, req) {
  const { outputText } = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const mod = { exports: {} };
  new Function("module", "exports", "require", "Date", outputText + `\n//# sourceURL=${name}`)(mod, mod.exports, req, FixedDate);
  return mod.exports;
}
function lib(name) {
  if (!libCache.has(name)) libCache.set(name, run(read(`lib/${name}`), name, (m) => lib(path.basename(m).replace(/(\.ts)?$/, ".ts"))));
  return libCache.get(name);
}
function loadSweep(variant) {
  let handler;
  run(source(variant), `sweep-${variant}.ts`, (m) => {
    if (m.startsWith("https://deno.land/")) return { serve: (h) => { handler = h; } };
    if (m.startsWith("https://esm.sh/")) return {};
    if (m.endsWith("_shared/monitoring.ts")) return { createMonitoredClient: () => current, withMonitoring: (_n, h) => h };
    if (m.startsWith("../../../lib/")) return lib(path.basename(m));
    throw new Error(`unexpected import ${m}`);
  });
  return handler;
}

// ---------- in-memory database ----------
const get = (row, col) => col.split(".").reduce((o, k) => (Array.isArray(o) ? o[0]?.[k] : o?.[k]), row);
const isTime = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d[T ]/.test(v);
const cmp = (a, b) => (isTime(a) && isTime(b) ? Date.parse(a) - Date.parse(b) : a < b ? -1 : a > b ? 1 : 0);
// How many bytes the selected columns of these rows take (rough JSON size, for the saving).
const WIDTH = { leads: 620, "lead_id, assigned_at": 90, "lead_id, assigned_at, leads!inner()": 101, "lead_id, employee_id, assigned_at": 143 };

// tables: { name: rows sorted by id }. Writes are recorded, never applied to the shared rows (overlay for this run).
function makeDb(tables, opts = {}) {
  const log = [];
  const reads = {};
  const overlay = new Map(); // lead id -> status for this run
  const closed = new Set(); // ended assignment ids for this run
  const db = { log, reads, overlay, closed };
  const rowsOf = (t) => tables[t] || [];
  class Q {
    constructor(t) { this.t = t; this.f = []; this.kind = "select"; }
    select(c, o) { this.cols = c; this.o = o; return this; }
    eq(c, v) { this.f.push((r) => get(r, c) === v); return this; }
    neq(c, v) { this.f.push((r) => get(r, c) !== v); return this; }
    is(c, v) { this.f.push((r) => (get(r, c) ?? null) === v); return this; }
    not(c, op, v) { if (op !== "is") throw new Error("not"); this.f.push((r) => (get(r, c) ?? null) !== v); return this; }
    gte(c, v) { this.f.push((r) => get(r, c) != null && cmp(get(r, c), v) >= 0); return this; }
    gt(c, v) { this.f.push((r) => get(r, c) != null && cmp(get(r, c), v) > 0); return this; }
    lte(c, v) { this.f.push((r) => get(r, c) != null && cmp(get(r, c), v) <= 0); return this; }
    in(c, v) { this.hasIn = true; const s = new Set(v); this.f.push((r) => s.has(get(r, c))); return this; }
    or(e) {
      const m = /^end_date\.is\.null,end_date\.gte\.(.+)$/.exec(e);
      if (!m) throw new Error(`or ${e}`);
      this.f.push((r) => r.end_date == null || r.end_date >= m[1]);
      return this;
    }
    order(c) { if (c !== "id") throw new Error("order"); this.sorted = true; return this; }
    range(a, b) { this.r = [a, b]; return this; }
    limit(n) { this.r = [0, n - 1]; return this; }
    single() { this.one = true; return this; }
    maybeSingle() { this.one = true; return this; }
    insert(v) { this.kind = "insert"; this.v = v; return this; }
    update(v) { this.kind = "update"; this.v = v; return this; }
    upsert(v) { this.kind = "upsert"; this.v = v; return this; }
    then(ok, bad) { return Promise.resolve().then(() => this.go()).then(ok, bad); }
    go() {
      if (this.kind !== "select") { log.push([this.kind, this.t, this.v, this.kind === "update" ? this.target ?? null : null]); return { data: null, error: null }; }
      if (opts.fail?.(this.t, this.cols, this)) return { data: null, error: { message: "fake failure" }, count: null };
      let rows = rowsOf(this.t).filter((r) => this.f.every((f) => f(r)));
      if (opts.corrupt) rows = opts.corrupt(this.t, String(this.cols), rows, this); // before the count, like rows missing in the database
      const total = rows.length;
      if (this.r) rows = rows.slice(this.r[0], this.r[1] + 1);
      else rows = rows.slice(0, 1000); // PostgREST cap
      const key = `${this.t}|${String(this.cols).replace(/\s+/g, " ").trim().slice(0, 60)}`;
      reads[key] = reads[key] || { calls: 0, rows: 0 };
      reads[key].calls += 1;
      reads[key].rows += rows.length;
      if (this.one) {
        const r = rows[0];
        if (this.t === "leads" && r && overlay.has(r.id)) return { data: { ...r, status: overlay.get(r.id) }, error: null };
        return { data: r ?? null, error: null };
      }
      const done = opts.onRead && (!this.r || rows.length < this.r[1] - this.r[0] + 1);
      if (opts.clone) rows = JSON.parse(JSON.stringify(rows, (k, v) => (k === "leads" ? undefined : v)));
      if (done) opts.onRead(this.t, String(this.cols)); // after the answer left the database
      return { data: rows, error: null, count: this.o?.count ? total : null };
    }
  }
  db.from = (t) => {
    const q = new Q(t);
    const eq = q.eq.bind(q);
    q.eq = (c, v) => { if (q.kind === "update") { q.target = [c, v]; return q; } eq(c, v); return q; };
    return q;
  };
  db.rpc = async (fn, args) => {
    if (fn === "get_working_calendar") return { data: tables.calendar, error: null };
    if (fn === "get_positive_number_holders") return { data: tables.holders || [], error: null };
    if (fn === "recycle_sweep_candidates") return { data: JSON.parse(JSON.stringify((opts.candidates ?? pickCandidates)(tables, args) ?? null, (k, v) => (k === "leads" && !Array.isArray(v) ? undefined : v))), error: null };
    log.push(["rpc", fn, args]);
    const h = args.p_lead_history_id || args.p_old_lead_history_id;
    const ended = h && (closed.has(h) || opts.isClosed?.(h));
    if (fn === "mark_lead_junk_atomic") {
      if (opts.refuseJunk?.(args.p_lead_id)) return { data: null, error: null };
      if (ended) return { data: null, error: { message: "already inactive" } };
      overlay.set(args.p_lead_id, "JUNK");
      closed.add(h);
    } else if (fn === "recycle_lead_atomic") {
      if (ended) return { data: null, error: { message: "already recycled" } };
      closed.add(h);
    }
    return { data: null, error: null };
  };
  return db;
}

async function sweep(handler, tables, nowMs, opts) {
  clock.now = nowMs;
  const db = makeDb(tables, opts);
  current = db;
  const trace = [];
  globalThis.__trace = (...x) => trace.push(x);
  const res = await handler(new Request("http://offline/"));
  const body = await res.json();
  return { body, trace, log: db.log, reads: db.reads, db };
}

// First difference between two sweeps, per kind. null = identical (leads, order, counts, statuses, actions, owners,
// pointers, notifications, logs).
function differences(a, b) {
  const out = [];
  const j = JSON.stringify;
  if (j(a.trace) !== j(b.trace)) out.push(["lead / NI count / status", a.trace.findIndex((t, i) => j(t) !== j(b.trace[i]))]);
  const rpcs = (r) => r.log.filter((l) => l[0] === "rpc");
  if (j(rpcs(a)) !== j(rpcs(b))) out.push(["action / new owner", j(rpcs(a).find((t, i) => j(t) !== j(rpcs(b)[i])))]);
  if (j(a.body) !== j(b.body)) out.push(["decision list", 0]);
  if (j(a.log) !== j(b.log)) out.push(["all writes", 0]);
  return out;
}

module.exports = { loadSweep, sweep, differences, WIDTH, lib, source };

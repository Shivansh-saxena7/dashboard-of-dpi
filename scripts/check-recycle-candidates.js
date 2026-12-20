// The sweep with the database pre-filter against the sweep before any of it, on made-up cases (no DB, no network).
// node scripts/check-recycle-candidates.js [cases]          default 10000
// node scripts/check-recycle-candidates.js --sql dir        read-only queries: the real SQL text against the JS copy
const fs = require("fs");
const path = require("path");
const { loadSweep, sweep, lib } = require("./recycle-offline/harness");
const { pick: candidates, WRONG } = require("./recycle-offline/candidates");
const { world, iso, D, H, int, pick, yes } = require("./recycle-offline/world")(["NEW", "NEW", "NEW", "NOT_CONNECTED", "NOT_CONNECTED", "SWITCHED_OFF", "NOT_INTERESTED", "NOT_INTERESTED", "CONNECTED", "CONNECTED", "CONVERTED", "CALLBACK", "JUNK"], 20261219);
const { MAX_NOT_INTERESTED, MAX_DATA_ATTEMPTS } = lib("calculateSLAStatus.ts");
const { QUIET_DAYS } = lib("recycleSweepCandidates.ts");
const j = JSON.stringify;

// Many leads right at the edges: 3 / 6 / 7 days ago and the SLA deadline, seconds to hours around now.
function edgeWorld() {
  const w = world(), near = () => (int(3) - 1) * pick([1e3, 60e3, 9 * 60e3, 11 * 60e3, H, 5 * H]);
  for (const l of w.tables.leads) {
    const h = l.lead_history[0];
    if (yes(0.5)) {
      h.last_activity_at = yes(0.85) ? iso(w.now - pick([0, 1, 3, 3, 3, 4, 6, 7]) * D + near()) : null;
      if (h.outcome_at) h.outcome_at = iso(w.now - pick([0, 1, 3, 3, 3, 4, 7]) * D + near());
      if (l.sla_deadline) l.sla_deadline = iso(w.now + near());
      if (yes(0.5)) h.assigned_at = iso(w.now - int(9) * D);
    }
    if (yes(0.5)) h.call_count = pick([null, 3, 3, 4]);
    if (yes(0.02)) l.lead_history.push({ ...h, id: h.id.slice(0, -1) + "x" });
    for (const r of w.tables.lead_history) if (r.id === h.id) Object.assign(r, { ...h, leads: r.leads });
  }
  return w;
}

// Same sweep = the same writes, the same decision for every lead that was sent, the same totals; and every lead that was
// not sent was only skipped by the old sweep.
function differences(a, b) {
  const out = [], sent = new Set(b.body.diagnostics?.map((d) => d.leadId));
  const { reads: _r, candidates: _c, diagnostics, ...rest } = b.body, { diagnostics: was, ...restWas } = a.body;
  if (j(a.log) !== j(b.log)) out.push("writes");
  if (j(restWas) !== j(rest)) out.push("totals");
  if (j(was?.filter((d) => sent.has(d.leadId))) !== j(diagnostics)) out.push("decisions");
  if (was?.some((d) => !sent.has(d.leadId) && d.action !== "SKIPPED")) out.push("a lead left out that the old sweep acted on");
  if (j(a.trace.filter((t) => sent.has(t[0]))) !== j(b.trace)) out.push("status");
  return out;
}

const old = loadSweep("old"), current = loadSweep("current");
async function sweepIn(mode, w, opts = {}, reads) {
  const row = { ...w.tables.lead_engine_settings[0], recycle_candidates_mode: mode, ...(reads ? { recycle_reads_mode: reads } : {}) };
  return sweep(current, { ...w.tables, lead_engine_settings: [row] }, w.now, opts);
}

function writeSql(dir) {
  const text = fs.readFileSync(path.join(__dirname, "../supabase/sql/2026-12-19_recycle_sweep_candidates.sql"), "utf8").replace(/\r\n/g, "\n");
  const body = text.split("as $$")[1].split("$$;")[0];
  const NOW = Date.parse("2026-12-17T12:00:00Z"), real = (s) => s.replace(/"([leh])(\d{7,8})(-0000-4000-8000-\d{11})([\dx])"/g, (_m, k, n, rest, last) => `"${n.length === 8 ? n : { l: "a", e: "e", h: "b" }[k] + n}${rest}${last === "x" ? "f" : last}"`);
  for (let f = 0; f < 5; f++) {
    const leads = [], hist = [], owners = new Set(), seen = new Set();
    while (leads.length < 1200) {
      const w = edgeWorld(), by = NOW - w.now;
      const t = JSON.parse(j(w.tables, (k, v) => (k === "leads" && !Array.isArray(v) ? undefined : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? iso(Date.parse(v) + by) : v)));
      for (const l of t.leads) {
        if (seen.has(l.id)) continue;
        seen.add(l.id);
        if (yes(0.03)) l.current_owner_id = null;
        if (yes(0.03)) l.is_personal_lead = null;
        if (yes(0.03)) l.lead_type = null;
        if (l.current_owner_id && yes(0.05)) owners.add(l.current_owner_id);
        leads.push(l);
        hist.push(...t.lead_history.filter((h) => h.lead_id === l.id && !h.is_active && h.outcome === "NOT_INTERESTED"), ...l.lead_history);
      }
    }
    const want = candidates({ leads, lead_history: hist }, { p_now: iso(NOW), p_leave_owners: [...owners], p_max_ni: MAX_NOT_INTERESTED, p_max_data_attempts: MAX_DATA_ATTEMPTS, p_quiet_days: QUIET_DAYS });
    const q = body.replace(/\bp_now\b/g, `'${iso(NOW)}'::timestamptz`).replace(/\bp_leave_owners\b/g, real(`'{${[...owners].map((o) => `"${o}"`).join()}}'::uuid[]`)).replace(/\bp_max_ni\b/g, MAX_NOT_INTERESTED).replace(/\bp_max_data_attempts\b/g, MAX_DATA_ATTEMPTS).replace(/\bp_quiet_days\b/g, QUIET_DAYS);
    const L = "id uuid,project text,mobile_normalized text,status text,sla_deadline timestamptz,recycle_count int,current_owner_id uuid,lead_type text,board_stage text,last_unjunked_at timestamptz,is_personal_lead boolean";
    const HH = "id uuid,lead_id uuid,assigned_at timestamptz,outcome text,outcome_at timestamptz,is_active boolean,sla_warning_sent_at timestamptz,assigned_by_type text,call_count int,last_activity_at timestamptz,paused_until timestamptz,pause_reason text,pause_expiry_warning_sent_at timestamptz,pause_expired_notified_at timestamptz";
    const lit = (v) => `'${real(j(v)).replace(/'/g, "''")}'::jsonb`;
    fs.writeFileSync(path.join(dir, `sql_vs_js_${f + 1}.sql`), `-- made-up rows only: the names leads / lead_history below are these lists, not the tables\nwith leads as materialized (select * from jsonb_to_recordset(${lit(leads.map(({ lead_history: _h, ...l }) => l))}) as t(${L})),\nlead_history as materialized (select * from jsonb_to_recordset(${lit(hist)}) as t(${HH})),\nwant as (select key id, value::int ni from jsonb_each_text(${lit(Object.fromEntries(want.leads.map((l) => [l.id, l.ni.length])))})),\ngot as materialized (select (${q}) r),\ng as (select e->>'id' id, jsonb_array_length(e->'ni') ni, e from got, jsonb_array_elements(r->'leads') e)\nselect (select (r->>'total')::int from got) total, ${want.total} want_total, (select count(*) from g) sent, (select count(*) from want) want_sent, (select count(*) from g full join want w using (id) where g.ni is distinct from w.ni) differ,\n(select count(*) from g join leads l on l.id::text=g.id where (g.e->>'status',g.e->>'current_owner_id',g.e->>'lead_type',g.e->>'board_stage',(g.e->>'sla_deadline')::timestamptz,(g.e->>'recycle_count')::int,(g.e->>'last_unjunked_at')::timestamptz,(g.e->>'is_personal_lead')::boolean) is distinct from (l.status,l.current_owner_id::text,l.lead_type,l.board_stage,l.sla_deadline,l.recycle_count,l.last_unjunked_at,l.is_personal_lead)) fields_differ;\n`);
  }
  console.log("written to", dir);
}

(async () => {
  if (process.argv[2] === "--sql") return writeSql(process.argv[3]);
  const N = Number(process.argv[2] || 10000), real = console.log;
  console.log = (...a) => { if (!/^recycle (reads|candidates) shadow/.test(String(a[0]))) real(...a); };
  const t = { cases: 0, differ: 0, leads: 0, sent: 0, recycled: 0, junked: 0, warned: 0, pauseNotices: 0, onLeaveRecords: 0 };
  const noticed = Object.fromEntries(WRONG.map((v) => [v, 0])), shadowSays = { ...noticed };
  let failed = 0;
  for (let c = 0; c < N; c++) {
    const w = edgeWorld(), refuseJunk = (id) => id.charCodeAt(3) % 3 === 0, a = await sweep(old, w.tables, w.now, { refuseJunk });
    if (!a.body.success) throw new Error(j(a.body));
    const note = (what, d) => { if (d.length) { t.differ++; if (t.differ < 4) console.log("case", c, what, j(d)); } };
    const on = await sweepIn("on", w, { refuseJunk }, pick(["off", "on", "shadow"]));
    note("on", differences(a, on));
    if (!a.body.skipped && (on.body.candidates?.used !== true || Object.keys(on.reads).some((k) => /^leads\||lead_history\|lead_id, assigned_at/.test(k) && !/status$/.test(k)))) note("on still read the full lists", [1]);
    for (const mode of ["off", "shadow"]) {
      const b = await sweepIn(mode, w, { refuseJunk });
      note(mode, differences(a, b));
      if (mode === "shadow" && !a.body.skipped && (b.body.candidates.missed !== 0 || b.body.candidates.failed)) note("shadow summary", [b.body.candidates]);
    }
    t.cases++; t.leads += a.body.totalChecked || 0; t.sent += on.body.candidates?.sent || 0; t.recycled += a.body.recycledCount || 0; t.junked += a.body.junkedCount || 0; t.warned += a.body.warnedCount || 0;
    if (/"PAUSE_EXP/.test(j(a.log))) t.pauseNotices++;
    if (/OWNER_ON_LEAVE/.test(j(a.log))) t.onLeaveRecords++;
    if (c < 1500 && !a.body.skipped) {
      for (const v of WRONG) {
        const wrong = { refuseJunk, candidates: (tb, args) => candidates(tb, args, v) };
        if (differences(a, await sweepIn("on", w, wrong)).length) noticed[v]++;
        const s = await sweepIn("shadow", w, wrong);
        if (s.body.candidates.missed) shadowSays[v]++;
        s.log = s.log.filter((l) => !j(l).includes("recycle_candidates_shadow"));
        if (differences(a, s).length) note("shadow moved something", [v]);
      }
      // the read fails or answers nonsense: the full lists, the same sweep, one warning
      for (const bad of [() => { throw new Error("fake failure"); }, () => null, () => ({ total: 0, leads: [{ id: "x" }] })]) {
        const b = await sweepIn("on", w, { refuseJunk, candidates: bad });
        const warn = b.log.filter((l) => j(l).includes('"recycle_candidates"'));
        b.log = b.log.filter((l) => !warn.includes(l));
        const d = differences(a, b);
        if (warn.length !== 1 || d.length) note("failed read", [...d, warn.length]);
      }
    }
  }
  console.log("random cases:", j(t));
  console.log("wrong filters noticed by the comparison (first 1500):", j(noticed), "| by shadow:", j(shadowSays));
  if (t.differ) failed++;
  if (N >= 1500 && [...Object.values(noticed), ...Object.values(shadowSays)].some((n) => !n)) { failed++; console.log("FAILED: a wrong filter is not noticed"); }
  if (QUIET_DAYS !== 3) { failed++; console.log("FAILED: the shortest timer changed, look at the SQL rules again"); }
  console.log(failed ? "check-recycle-candidates FAILED" : "check-recycle-candidates: 0 differences.");
  process.exit(failed ? 1 : 0);
})();

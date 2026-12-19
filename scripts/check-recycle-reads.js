// Step 2: the recycle sweep's old and new reads on made-up cases (no DB, no network).
// node scripts/check-recycle-reads.js [cases]      default 10000
// "old" = the source before recycle_reads_mode; the sweep in this checkout is run with the setting missing / off,
// unknown, shadow and on, and all must act exactly like old.
// Also: a lead that becomes JUNK (or comes back from JUNK) between the two reads, and failed reads.
const { loadSweep, sweep, differences } = require("./recycle-offline/harness");
const N = Number(process.argv[2] || 10000);
let seed = 20261218;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (n) => Math.floor(rnd() * n);
const pick = (a) => a[int(a.length)];
const yes = (p) => rnd() < p;
const uid = (kind, n) => `${kind}${String(int(16 ** 6)).padStart(7, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const H = 3600e3, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const byId = (a, b) => (a.id < b.id ? -1 : 1);

function world() {
  const now = Date.parse("2026-12-14T00:00:00+05:30") + int(7) * D + (yes(0.75) ? 10.5 * H + int(32) * 15 * 60e3 : int(96) * 15 * 60e3);
  const day = iso(now).slice(0, 10);
  const employees = Array.from({ length: 2 + int(6) }, (_, i) => ({ id: uid("e", i), name: "E", team_id: pick(["t1", "t2", null]), role: pick(["employee", "employee", "team_leader", "admin"]), is_active: yes(0.9), rr_eligible: yes(0.9) })).sort(byId);
  const emp = () => pick(employees).id;
  const projects = ["Alpha", "Beta ", "gamma", null];
  const leads = [], lead_history = [], lead_notes = [], lead_guard_events = [], lead_restore_log = [], removals = [];
  let n = 0;
  for (let i = 0; i < 1 + int(9); i++) {
    const status = pick(["NEW", "NEW", "NEW", "NOT_INTERESTED", "NOT_INTERESTED", "NOT_INTERESTED", "CONNECTED", "NO_ANSWER", "CALLBACK", "CONVERTED", "JUNK"]);
    const activeAt = now - int(40 * 24) * H;
    const lead = { id: uid("l", i), project: pick(projects), mobile_normalized: `000000000${int(4)}`, status, sla_deadline: yes(0.8) ? iso(activeAt + int(72) * H) : null, recycle_count: int(5), current_owner_id: emp(), lead_type: pick(["LEAD", "LEAD", "LEAD", "DATA"]), board_stage: pick(["LEADS", "LEADS", "LEADS", "FOLLOW_UP", "VISIT", "BOOKING", null]), last_unjunked_at: null, is_personal_lead: yes(0.05), lead_history: [] };
    const ended = int(6);
    let at = activeAt;
    const times = [];
    for (let k = 0; k < ended; k++) {
      if (!yes(0.15)) at -= 1 + int(200) * H; // 15%: two assignments at the same moment
      times.push(at);
      lead_history.push({ id: uid("h", n++), lead_id: lead.id, employee_id: yes(0.05) ? null : emp(), assigned_at: iso(at), outcome: yes(0.45) ? "NOT_INTERESTED" : pick([null, "CONNECTED"]), is_active: false, leads: lead });
    }
    if (yes(0.25)) lead.last_unjunked_at = iso((times.length ? pick(times) : activeAt) + (yes(0.5) ? 0 : int(5) * H)); // also exactly at an assignment
    if (status !== "JUNK" || yes(0.1)) {
      const ni = status === "NOT_INTERESTED" || yes(0.1);
      const out = ni || yes(0.3) ? iso(Math.min(now, activeAt + int(400) * H)) : null;
      const paused = yes(0.15);
      const h = { id: uid("h", n++), lead_id: lead.id, employee_id: lead.current_owner_id, assigned_at: iso(activeAt), outcome: ni ? "NOT_INTERESTED" : null, outcome_at: out, is_active: true, sla_warning_sent_at: yes(0.3) ? iso(now - D) : null, assigned_by_type: pick(["SYSTEM", "SYSTEM", "TEAM_LEADER", "ADMIN"]), call_count: int(8), last_activity_at: yes(0.8) ? iso(Math.min(now, activeAt + int(500) * H)) : null, paused_until: paused ? iso(now + (int(10) - 4) * D) : null, pause_reason: paused ? pick(["VISIT_LOCK", "SNOOZE", "VISIT_PENDING_VERIFICATION"]) : null, pause_expiry_warning_sent_at: null, pause_expired_notified_at: yes(0.5) ? iso(now - H) : null };
      lead.lead_history = [h];
      lead_history.push({ ...h, leads: lead });
      if (yes(0.2)) lead_notes.push({ id: uid("n", i), lead_history_id: h.id, reminder_at: iso(now + (int(20) - 8) * D) });
    }
    if (yes(0.1)) lead_restore_log.push({ id: uid("r", i), lead_id: lead.id, protected_until: iso(now + (int(6) - 2) * D), undone_at: null });
    if (yes(0.1)) lead_guard_events.push({ id: uid("g", i), lead_id: lead.id, action: "JUNK_REFUSED", source: "x", lead_owner_id: null, created_at: iso(now - int(40) * H) });
    if (yes(0.2)) removals.push({ lead_id: lead.id, removed_employee_id: emp() });
    leads.push(lead);
  }
  const rules = yes(0.3) ? Array.from({ length: 1 + int(4) }, () => ({ project: pick(["Alpha", "beta"]), assigned_employee_id: emp(), employees: { is_active: true } })) : [];
  const holders = leads.filter(() => yes(0.15)).map((l) => ({ lead_id: uid("l", 99), mobile: l.mobile_normalized, project_key: (l.project || "").trim().toLowerCase(), owner_id: emp(), owner_active: yes(0.9), rank: 1 + int(4) }));
  const mode = () => pick(["off", "shadow", "enforce"]);
  return {
    now,
    tables: {
      lead_engine_settings: [{ id: 1, round_robin_pointer_employee_id: yes(0.8) ? emp() : null, restricted_pool_pointer_employee_id: yes(0.8) ? emp() : null, first_half_start_time: "10:30:00", sla_office_end_time: "18:30:00", sla_weekly_off_day: 2, working_days_timers_enabled: yes(0.8), auto_junk_enabled: yes(0.9), auto_recycle_enabled: yes(0.95), max_auto_junk_per_sweep: pick([20, 1, 2]), recycle_sibling_guard_mode: mode(), reminder_hold_mode: mode(), reminder_hold_max_days: 30, restore_hold_mode: mode() }],
      calendar: { weekly_off_day: 2, timers_enabled: yes(0.8), ranges: yes(0.2) ? [{ id: "p", starts_at: iso(now - 5 * D), ends_at: iso(now - 4 * D), reason: "x", kind: "HOLIDAY" }] : [] },
      leads: leads.filter((l) => l.lead_history.length).sort(byId), lead_history: lead_history.sort(byId), employees,
      project_assignment_rules: rules, project_exclusion_rules: yes(0.2) ? [{ project: "Alpha", excluded_employee_id: emp() }] : [], employee_project_allowlist: yes(0.2) ? [{ employee_id: emp(), project: pick(["Alpha", "gamma"]) }] : [],
      lead_forced_removals: removals, project_rule_pointers: yes(0.3) ? [{ project: "alpha", last_assigned_employee_id: emp() }] : [],
      attendance: employees.filter(() => yes(0.8)).map((e) => ({ employee_id: e.id, date: day, shift_end_at: null })),
      employee_leave_periods: yes(0.2) ? [{ id: "v", employee_id: emp(), start_date: iso(now - 3 * D).slice(0, 10), end_date: yes(0.5) ? iso(now + 2 * D).slice(0, 10) : iso(now - D).slice(0, 10), open_ended_nudge_sent_at: null }] : [],
      lead_notes: lead_notes.sort(byId), lead_guard_events: lead_guard_events.sort(byId), lead_restore_log: lead_restore_log.sort(byId), holders
    }
  };
}

// One NOT_INTERESTED lead with two earlier NOT_INTERESTED results (due for auto-JUNK), one free person on shift.
function raceWorld() {
  const now = Date.parse("2026-12-17T12:00:00+05:30");
  const lead = { id: "lead-race", project: null, mobile_normalized: "m1", status: "NOT_INTERESTED", sla_deadline: null, recycle_count: 1, current_owner_id: "e1", lead_type: "LEAD", board_stage: "LEADS", last_unjunked_at: null, is_personal_lead: false };
  const h = (id, employee_id, days, active) => ({ id, lead_id: lead.id, employee_id, assigned_at: iso(now - days * D), outcome: "NOT_INTERESTED", outcome_at: iso(now - (days - 1) * D), is_active: active, call_count: 2, last_activity_at: iso(now - (days - 1) * D), assigned_by_type: "SYSTEM", sla_warning_sent_at: null, paused_until: null, pause_reason: null, leads: lead });
  const active = h("h3", "e1", 20, true);
  lead.lead_history = [{ ...active, leads: undefined }];
  const { tables } = world();
  Object.assign(tables, {
    leads: [lead], lead_history: [h("h1", "e2", 60, false), h("h2", "e3", 40, false), active],
    employees: ["e1", "e2", "e3", "e4"].map((id) => ({ id, name: "E", team_id: null, role: "employee", is_active: true, rr_eligible: true })),
    attendance: ["e1", "e2", "e3", "e4"].map((employee_id) => ({ employee_id, date: "2026-12-17", shift_end_at: null })),
    lead_engine_settings: [{ ...tables.lead_engine_settings[0], auto_junk_enabled: true, auto_recycle_enabled: true, max_auto_junk_per_sweep: 20, reminder_hold_mode: "off", restore_hold_mode: "off", recycle_sibling_guard_mode: "off", working_days_timers_enabled: true }],
    calendar: { weekly_off_day: 2, timers_enabled: true, ranges: [] },
    project_assignment_rules: [], project_exclusion_rules: [], employee_project_allowlist: [], lead_forced_removals: [], project_rule_pointers: [], employee_leave_periods: [], lead_notes: [], lead_guard_events: [], lead_restore_log: [], holders: []
  });
  return { now, tables, lead, active };
}

async function race(handler, event, when = "between", mode) {
  const w = raceWorld();
  if (mode) w.tables.lead_engine_settings[0].recycle_reads_mode = mode;
  const closed = new Set();
  const happen = () => event(w, closed);
  if (when === "before") happen();
  let first = true;
  const r = await sweep(handler, w.tables, w.now, {
    clone: true,
    isClosed: (id) => closed.has(id),
    onRead: (t, cols) => {
      const oneOfTheTwo = (t === "leads" && cols.includes("lead_history!inner")) || (t === "lead_history" && cols.startsWith("lead_id, assigned_at"));
      if (when === "between" && first && oneOfTheTwo) { first = false; happen(); }
    }
  });
  const calls = r.log.filter((l) => l[0] === "rpc").map((l) => l[1]);
  const worked = r.body.junkedCount + r.body.recycledCount;
  return `${calls.join("+") || "no action"}${calls.length ? (worked ? " -> done" : " -> refused by the DB") : ""}`;
}
const toJunk = (w, closed) => { w.lead.status = "JUNK"; w.active.is_active = false; closed.add(w.active.id); w.tables.leads = []; };
// a status changed to JUNK without closing the assignment (no known path today; worst case)
const toJunkOpen = (w) => { w.lead.status = "JUNK"; };
// the official ways out of JUNK set last_unjunked_at and open a new assignment
const startJunk = (w) => { w.lead.status = "JUNK"; w.hidden = w.tables.leads; w.tables.leads = []; w.active.is_active = false; };
const outOfJunk = (w) => {
  w.lead.status = "NEW"; w.lead.last_unjunked_at = iso(w.now);
  const h = { ...w.active, id: "h4", is_active: true, assigned_at: iso(w.now), outcome: null, outcome_at: null, last_activity_at: null };
  w.lead.lead_history = [{ ...h, leads: undefined }]; w.tables.lead_history = [...w.tables.lead_history, h]; w.tables.leads = [w.lead];
};

// The current sweep in one mode. The extra "reads" block of the answer is taken off before comparing.
const current = loadSweep("current");
const shadowLines = [];
async function sweepIn(mode, tables, now, opts) {
  const row = { ...tables.lead_engine_settings[0] };
  if (mode !== undefined) row.recycle_reads_mode = mode;
  const r = await sweep(current, { ...tables, lead_engine_settings: [row] }, now, opts);
  r.info = r.body.reads;
  delete r.body.reads;
  return r;
}

(async () => {
  console.log = ((real) => (...a) => { if (!String(a[0]).startsWith("recycle reads shadow")) real(...a); else shadowLines.push(String(a[0])); })(console.log);
  const old = loadSweep("old"), naive = loadSweep("ni-after");
  let failed = 0;
  const t = { cases: 0, differ: 0, leads: 0, recycled: 0, junked: 0, junkRefused: 0, warned: 0, withNiTwice: 0, sameMoment: 0, unjunked: 0, backToPrevious: 0, siblingActions: 0, restoreHold: 0, offDay: 0 };
  const perMode = { off: { cases: 0, differ: 0 }, unknown: { cases: 0, differ: 0 }, shadow: { cases: 0, differ: 0 }, on: { cases: 0, differ: 0 } };
  let shadowOwnerLeads = 0, shadowNoticed = 0, shadowMoved = 0;
  const noticed = { "broken-prev": 0, "broken-ni": 0 };
  const broken = Object.keys(noticed).map((v) => [v, loadSweep(v)]);
  for (let c = 0; c < N; c++) {
    const { now, tables } = world();
    const refuseJunk = (id) => id.charCodeAt(3) % 3 === 0;
    const a = await sweep(old, tables, now, { refuseJunk });
    if (!a.body.success) throw new Error(JSON.stringify(a.body));
    for (const [name, mode] of [["off", c % 2 ? "off" : undefined], ["unknown", "ON "], ["shadow", "shadow"], ["on", "on"]]) {
      if (name === "unknown" && c >= 1000) continue;
      const b = await sweepIn(mode, tables, now, { refuseJunk });
      const d = differences(a, b);
      // off: also the very same reads, nothing more and nothing less
      if ((name === "off" || name === "unknown") && (b.info !== undefined || JSON.stringify(a.reads) !== JSON.stringify(b.reads))) d.push(["reads", 0]);
      if (name === "shadow" && !a.body.skipped) {
        if (!b.info || b.info.failed || b.info.differences !== 0) d.push(["shadow summary", JSON.stringify(b.info)]);
        shadowOwnerLeads += b.info?.ownerLeads || 0;
      }
      perMode[name].cases += 1;
      if (d.length) { t.differ += 1; perMode[name].differ += 1; if (t.differ < 4) console.log("case", c, name, JSON.stringify(d).slice(0, 400)); }
    }
    t.cases += 1;
    if (a.body.skipped) t.offDay += 1;
    t.leads += a.trace.length;
    t.recycled += a.body.recycledCount || 0;
    t.junked += a.body.junkedCount || 0;
    t.junkRefused += a.body.junkRefused || 0;
    t.warned += a.body.warnedCount || 0;
    t.withNiTwice += a.trace.filter((x) => x[1] >= 2).length;
    t.unjunked += tables.leads.filter((l) => l.last_unjunked_at).length;
    t.sameMoment += new Set(tables.lead_history.map((h) => h.lead_id + h.assigned_at)).size < tables.lead_history.length ? 1 : 0;
    const s = JSON.stringify(a.log);
    if (s.includes("recycle_prev_owner_fallback")) t.backToPrevious += 1;
    if (s.includes('"holderOwner"')) t.siblingActions += 1;
    if (s.includes('"RESTORE_HOLD"')) t.restoreHold += 1;
    // new reads that lose rows: shadow must say so, and must still act exactly like old
    if (c < 1000 && !a.body.skipped) {
      const lossy = { refuseJunk, corrupt: (_t, cols, rows) => (cols.includes("leads!inner()") ? rows.slice(1) : rows) };
      const b = await sweepIn("shadow", tables, now, lossy);
      const warned = b.log.filter((l) => l[1] === "system_anomaly_log" && JSON.stringify(l).includes("recycle_reads_shadow"));
      if (b.info.differences > 0) shadowNoticed += 1;
      if ((b.info.differences > 0) !== (warned.length === 1)) shadowMoved += 1;
      if (/[a-z][0-9a-f]{7}-0000/.test(JSON.stringify([b.info, warned]))) shadowMoved += 1; // an id in the summary
      b.log = b.log.filter((l) => !warned.includes(l));
      if (differences(a, b).length) shadowMoved += 1;
    }
    if (c < 1000) for (const [v, h] of broken) if (differences(a, await sweep(h, tables, now, { refuseJunk })).length) noticed[v] += 1;
  }
  console.log("random cases:", JSON.stringify(t));
  console.log("deliberately wrong versions noticed in the first 1000:", JSON.stringify(noticed));
  console.log("per mode:", JSON.stringify(perMode), "| leads whose previous owners shadow compared:", shadowOwnerLeads);
  console.log(`shadow with new reads that lose a row: noticed in ${shadowNoticed} of the first 1000, sweep changed or wrong log: ${shadowMoved}`);
  if (N >= 1000 && (!shadowNoticed || !shadowOwnerLeads)) failed += 1;
  if (shadowMoved) failed += 1;
  if (shadowLines.some((l) => /[a-z][0-9a-f]{7}-0000/.test(l))) { failed += 1; console.log("FAILED: an id in the shadow log line"); }
  if (t.differ) failed += 1;
  if (N >= 1000 && Object.values(noticed).some((n) => n === 0)) { failed += 1; console.log("FAILED: the comparison does not notice a wrong version"); }

  // Failed reads: same answer, same log
  const failing = { "NOT_INTERESTED read fails": (tb, cols) => tb === "lead_history" && cols.startsWith("lead_id, assigned_at"), "previous owners read fails": (tb, cols) => tb === "lead_history" && cols.startsWith("lead_id, employee_id") };
  for (const [name, fail] of Object.entries(failing)) {
    const w = raceWorld();
    w.lead.status = "NEW"; w.lead.sla_deadline = iso(w.now - 3 * D); w.lead.lead_history[0].last_activity_at = null; w.lead.lead_history[0].outcome_at = null;
    w.tables.lead_history.forEach((h) => { h.outcome = null; });
    const want = await sweep(old, w.tables, w.now, { fail });
    for (const mode of ["off", "shadow", "on"]) {
      const same = differences(want, await sweepIn(mode, w.tables, w.now, { fail })).length === 0;
      console.log(`${name} (${mode}): ${same ? "same" : "DIFFERENT"}`);
      if (!same) failed += 1;
    }
    // only the new reads fail: shadow still acts like old
    const onlyNew = (tb, cols, q) => fail(tb, cols) && (cols.includes("leads!inner()") || q.hasIn);
    const b = await sweepIn("shadow", w.tables, w.now, { fail: onlyNew });
    const same = differences(await sweep(old, w.tables, w.now), b).length === 0 && !!b.info.failed;
    console.log(`${name}, only the new one (shadow): ${same ? "same, reported as " + b.info.failed : "DIFFERENT"}`);
    if (!same) failed += 1;
  }

  // Between the two reads
  const table = [
    ["nothing happens", () => {}, null],
    ["becomes JUNK (assignment closed)", toJunk, null],
    ["becomes JUNK (assignment left open)", toJunkOpen, null],
  ];
  for (const [name, ev] of table) console.log(`${name}: old = ${await race(old, ev)} | first idea = ${await race(naive, ev)} | new = ${await race(current, ev, "between", "on")} | truth = ${await race(old, ev, "before")}`);
  const back = async (h, when, mode) => {
    const w = raceWorld(); if (mode) w.tables.lead_engine_settings[0].recycle_reads_mode = mode; startJunk(w); if (when === "before") outOfJunk(w);
    let first = true;
    const r = await sweep(h, w.tables, w.now, { clone: true, onRead: (tb, cols) => { if (when === "between" && first && ((tb === "leads" && cols.includes("lead_history!inner")) || cols.startsWith("lead_id, assigned_at"))) { first = false; outOfJunk(w); } } });
    return `${r.trace.map((x) => `NI ${x[1]} ${x[2]}`).join() || "not in this sweep"}; actions ${r.log.filter((l) => l[0] === "rpc").length}`;
  };
  const backNew = await back(current, "between", "on"), backTruth = await back(old, "before");
  console.log(`comes back from JUNK: new = ${backNew} | truth = ${backTruth}`);
  if (backNew !== backTruth) failed += 1;
  for (const ev of [toJunk, toJunkOpen]) if ((await race(current, ev, "between", "on")) !== "no action") failed += 1;
  if ((await race(current, () => {}, "between", "on")) !== (await race(old, () => {}))) failed += 1;

  console.log(failed ? `check-recycle-reads FAILED (${failed})` : "check-recycle-reads: all known answers and guards pass.");
  process.exit(failed ? 1 : 0);
})();

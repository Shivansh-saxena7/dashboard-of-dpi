// Step 1: old and new reads on one read-only snapshot (ids and times only), 96 times a day.
// node scripts/recycle-offline/snapshot.js <snapshot.json>
const fs = require("fs");
const { loadSweep, sweep, differences, WIDTH } = require("./harness");
const snap = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function tablesFor(day) {
  const t = {};
  for (const [k, v] of Object.entries(snap)) if (Array.isArray(v)) t[k] = v;
  const leads = snap.leads.map((l) => ({ ...l, lead_history: [] }));
  const byLead = new Map(leads.map((l) => [l.id, l]));
  const history = [
    ...snap.active.map((h) => ({ ...h, leads: byLead.get(h.lead_id) })),
    ...snap.ended.map(([id, lead_id, employee_id, assigned_at, ni]) => ({ id, lead_id, employee_id, assigned_at, outcome: ni ? "NOT_INTERESTED" : null, is_active: false, leads: byLead.get(lead_id) }))
  ].sort(byId);
  for (const h of history) if (h.is_active) h.leads?.lead_history.push({ ...h, leads: undefined });
  for (const k of ["employees", "lead_notes", "lead_guard_events", "lead_restore_log"]) t[k] = [...(t[k] || [])].sort(byId);
  // !inner: a lead without an active assignment is not returned
  t.leads = leads.filter((l) => l.lead_history.length).sort(byId);
  t.lead_history = history;
  t.calendar = { weekly_off_day: snap.lead_engine_settings[0].sla_weekly_off_day, timers_enabled: snap.lead_engine_settings[0].working_days_timers_enabled, ranges: (snap.non_working_periods || []).filter((p) => !p.cancelled_at) };
  if (day !== "2026-12-18") {
    // a later day: the same people come to work as on 18 Dec
    const prev = new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
    const people = [...new Set(snap.attendance.filter((a) => a.date === "2026-12-18").map((a) => a.employee_id))];
    t.attendance = [prev, day].flatMap((date) => people.map((employee_id) => ({ employee_id, date, shift_end_at: null })));
  }
  return t;
}

(async () => {
  const old = loadSweep("old");
  const neu = loadSweep("new");
  const refuseJunk = (id) => parseInt(id.slice(-1), 16) < 8; // the DB refuses many junk calls; half here
  let bad = 0;
  for (const day of (process.argv[3] ?? "2026-12-18,2026-12-21,2026-12-24").split(",").filter((d) => d !== "none")) {
    const tables = tablesFor(day);
    const sum = { sweeps: 0, skipped: 0, leads: 0, differ: 0, recycled: 0, junked: 0, junkRefused: 0, warned: 0, otherWrites: 0 };
    const cost = { old: {}, new: {} };
    for (let i = 0; i < 96; i++) {
      const now = Date.parse(`${day}T00:00:00+05:30`) + i * 15 * 60e3;
      const a = await sweep(old, tables, now, { refuseJunk });
      const b = await sweep(neu, tables, now, { refuseJunk });
      if (!a.body.success || !b.body.success) throw new Error(JSON.stringify([a.body, b.body]).slice(0, 400));
      const d = differences(a, b);
      if (d.length) { bad += 1; sum.differ += 1; if (bad < 4) console.log(day, i, JSON.stringify(d).slice(0, 300)); }
      sum.sweeps += 1;
      if (a.body.skipped) sum.skipped += 1;
      sum.leads += a.trace.length;
      sum.recycled += a.body.recycledCount || 0;
      sum.junked += a.body.junkedCount || 0;
      sum.junkRefused += a.body.junkRefused || 0;
      sum.warned += a.body.warnedCount || 0;
      for (const [k, r] of [["old", a], ["new", b]]) for (const [q, c] of Object.entries(r.reads)) {
        if (!/^lead_history\|lead_id/.test(q)) continue;
        const e = (cost[k][q] = cost[k][q] || { calls: 0, rows: 0 });
        e.calls += c.calls;
        e.rows += c.rows;
      }
    }
    console.log(day, JSON.stringify(sum));
    for (const k of ["old", "new"]) for (const [q, c] of Object.entries(cost[k])) console.log(`   ${k}  ${q.split("|")[1]}  calls ${c.calls}  rows ${c.rows}  ~${((c.rows * WIDTH[q.split("|")[1]]) / 1e6).toFixed(1)} MB raw`);
  }
  for (const v of ["broken-prev", "broken-ni"]) {
    const h = loadSweep(v);
    const tables = tablesFor("2026-12-21");
    let seen = 0;
    for (let i = 44; i < 72; i += 4) {
      const now = Date.parse("2026-12-21T00:00:00+05:30") + i * 15 * 60e3;
      if (differences(await sweep(old, tables, now, { refuseJunk }), await sweep(h, tables, now, { refuseJunk })).length) seen += 1;
    }
    console.log(`deliberately wrong version ${v}: noticed in ${seen}/7 sweeps`);
  }
  console.log(bad ? `FAILED: ${bad} sweeps differ` : "OK: 0 differences");
  process.exit(bad ? 1 : 0);
})();

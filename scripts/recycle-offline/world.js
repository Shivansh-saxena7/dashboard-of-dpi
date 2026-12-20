// Made-up worlds for the offline sweep tests (no real data). Same seed = same worlds.
const STATUSES = ["NEW", "NEW", "NEW", "NOT_INTERESTED", "NOT_INTERESTED", "NOT_INTERESTED", "CONNECTED", "NO_ANSWER", "CALLBACK", "CONVERTED", "JUNK"];
module.exports = (statuses = STATUSES, seedStart = 20261218) => {
let seed = seedStart;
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
    const status = pick(statuses);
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
  return { world, iso, D, H, int, pick, yes };
};

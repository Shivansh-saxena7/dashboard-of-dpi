// The rules of supabase/sql/2026-12-19_recycle_sweep_candidates.sql in JavaScript, for the offline sweep tests.
// check-recycle-candidates.js --sql writes a read-only query that compares this copy with the real SQL text.
const DAY = 864e5, SPARE = 10 * 60e3;
const n0 = (v) => v ?? 0;
function pick(tables, a, wrong = "") {
  const now = Date.parse(a.p_now), ni = new Map(), young = now - a.p_quiet_days * DAY + SPARE;
  for (const h of tables.lead_history) if (h.outcome === "NOT_INTERESTED") ni.set(h.lead_id, [...(ni.get(h.lead_id) || []), h.assigned_at]);
  const all = tables.leads.filter((l) => l.status !== "JUNK" && l.lead_history.length);
  const quiet = (l) => {
    const h = l.lead_history[0], count = n0(ni.get(l.id)?.length), recent = (t) => t == null || Date.parse(t) > young;
    const talked = ["CONNECTED", "CONVERTED"].includes(l.status), data = l.lead_type === "DATA", byCalls = ["NEW", "NOT_CONNECTED", "SWITCHED_OFF"].includes(l.status);
    if (l.lead_history.length !== 1 || l.current_owner_id == null) return false;
    if (wrong !== "leave" && a.p_leave_owners.includes(l.current_owner_id)) return false;
    if (wrong !== "pause" && h.paused_until != null) return false;
    return !!l.is_personal_lead || (data && talked)
      || (data && byCalls && n0(h.call_count) < a.p_max_data_attempts + (wrong === "calls" ? 1 : 0) && (wrong === "ni" || count < a.p_max_ni))
      || (!((data || l.lead_type == null) && byCalls) && (talked || wrong === "ni" || count < a.p_max_ni) && recent(h.outcome_at) && (wrong === "activity" || recent(h.last_activity_at))
        && (wrong === "sla" || l.status !== "NEW" || l.sla_deadline == null || Date.parse(l.sla_deadline) > now + SPARE));
  };
  return { total: all.length, leads: all.filter((l) => !quiet(l)).map((l) => ({ ...l, ni: ni.get(l.id) || [] })) };
}
module.exports = { pick, WRONG: ["leave", "pause", "calls", "ni", "activity", "sla"] };

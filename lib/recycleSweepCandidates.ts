// Recycle sweep, pre-filter in the database (2026-12-19): recycle_sweep_candidates returns only the leads for which the
// sweep could do anything now. Used according to lead_engine_settings.recycle_candidates_mode (off / shadow / on).
// No decision is taken here. Checked offline by scripts/check-recycle-candidates.js.
import { FOLLOWUP_INACTIVITY_RECYCLE_DAYS, FOLLOWUP_INACTIVITY_WARNING_DAYS, MAX_DATA_ATTEMPTS, MAX_NOT_INTERESTED, RECYCLE_COOLDOWN_DAYS } from "./calculateSLAStatus.ts";
import { OWNER_PICK_STATUSES } from "./recycleSweepReads.ts";

// The shortest of all timers. A shorter one set later makes this shorter too.
export const QUIET_DAYS = Math.min(FOLLOWUP_INACTIVITY_WARNING_DAYS, FOLLOWUP_INACTIVITY_RECYCLE_DAYS, ...Object.values(RECYCLE_COOLDOWN_DAYS));

// deno-lint-ignore no-explicit-any
type Candidates = { leads: any[]; notInterested: { lead_id: string; assigned_at: string }[]; total: number; error: { message: string } | null };

// deno-lint-ignore no-explicit-any
export async function readSweepCandidates(supabase: any, leaveOwnerIds: Iterable<string>): Promise<Candidates> {
  const failed = (message: string): Candidates => ({ leads: [], notInterested: [], total: 0, error: { message } });
  try {
    const { data, error } = await supabase.rpc("recycle_sweep_candidates", {
      p_now: new Date().toISOString(),
      p_leave_owners: [...leaveOwnerIds],
      p_max_ni: MAX_NOT_INTERESTED,
      p_max_data_attempts: MAX_DATA_ATTEMPTS,
      p_quiet_days: QUIET_DAYS
    });
    if (error) return failed(error.message);
    if (!Array.isArray(data?.leads) || typeof data.total !== "number" || data.total < data.leads.length) return failed("unexpected answer");
    const notInterested = [];
    const leads = [];
    for (const { ni, ...lead } of data.leads) {
      if (!Array.isArray(ni) || !Array.isArray(lead.lead_history)) return failed("unexpected lead");
      for (const assigned_at of ni) notInterested.push({ lead_id: lead.id, assigned_at });
      leads.push(lead);
    }
    return { leads, notInterested, total: data.total, error: null };
  } catch (e) {
    return failed(String((e as Error)?.message ?? e));
  }
}

// Shadow: leads of the full list that the filter left out although the sweep does something with them. Must be 0.
// A lead changed between the two reads can count once; a real miss comes back every sweep. Numbers only.
export function compareCandidates(p: {
  // deno-lint-ignore no-explicit-any
  leads: any[];
  picked: Candidates;
  onLeave: ReadonlySet<string>;
  // deno-lint-ignore no-explicit-any
  statusOf: (lead: any, activeHistory: any) => { slaStatusPlain: string; slaStatusHeld: string; slaStatus: string };
}): { failed?: string; leads: number; sent: number; missed: number } {
  const out = { leads: p.leads.length, sent: p.picked.leads.length, missed: 0 };
  if (p.picked.error) return { failed: "read", ...out };
  const sent = new Set(p.picked.leads.map((l) => l.id));
  const acts = (s: string) => OWNER_PICK_STATUSES.has(s) || s === "JUNK_ELIGIBLE" || s === "FOLLOWUP_INACTIVITY_WARNING";
  for (const lead of p.leads) {
    if (sent.has(lead.id)) continue;
    const active = lead.lead_history[0];
    if (!active) continue;
    const s = p.statusOf(lead, active);
    if (active.paused_until || p.onLeave.has(lead.current_owner_id) || acts(s.slaStatusPlain) || acts(s.slaStatusHeld) || acts(s.slaStatus)) out.missed += 1;
  }
  return out;
}

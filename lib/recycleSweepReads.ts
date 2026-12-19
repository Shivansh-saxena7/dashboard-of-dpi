// Recycle sweep, smaller reads (2026-12-18). Used by supabase/functions/recycle-stale-leads/index.ts according to
// lead_engine_settings.recycle_reads_mode (off / shadow / on). Compared with the old reads offline by
// scripts/check-recycle-reads.js. Decisions stay in the sweep; only which rows are read changes.
import { fetchAllRows } from "./fetchAllRows.ts";
import { buildPreviousOwnerEndTimes, type LeadHistoryOwnerRow } from "./pickRecycleOwner.ts";

export const PREVIOUS_OWNER_CHUNK = 100;

// #4: NOT_INTERESTED rows of leads that are not JUNK (the sweep never looks at JUNK leads). Must be read BEFORE the
// leads: a lead turned JUNK in between is then simply not in the leads list, and a lead taken out of JUNK in between
// has last_unjunked_at = now, so its older NOT_INTERESTED rows do not count anyway.
// deno-lint-ignore no-explicit-any
export function readNotInterestedRows(supabase: any): Promise<{ data: any[]; error: any }> {
  return fetchAllRows(
    () =>
      supabase
        .from("lead_history")
        .select("lead_id, assigned_at, leads!inner()", { count: "exact" })
        .eq("outcome", "NOT_INTERESTED")
        .neq("leads.status", "JUNK")
        .order("id"),
    { anomalyContext: { supabase, source: "recycle-stale-leads:notInterested" } }
  );
}

// The statuses for which the sweep picks a new owner.
export const OWNER_PICK_STATUSES: ReadonlySet<string> = new Set([
  "SLA_BREACHED",
  "RECYCLE_READY",
  "DATA_MAX_ATTEMPTS_REACHED",
  "FOLLOWUP_INACTIVITY_RECYCLE_READY"
]);

// #3: previous owners only of the leads that may get a new owner this sweep. Nobody on shift (or outside recycle
// hours) = nobody can be picked = nothing to read.
export async function readPreviousOwners(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leadIds: readonly string[],
  activeAssignedAtByLead: Map<string, string | null | undefined>,
  anyReceiver: boolean
  // deno-lint-ignore no-explicit-any
): Promise<{ owners: Map<string, Map<string, number>>; loaded: ReadonlySet<string>; error: any }> {
  const loaded = new Set<string>();
  const rows: LeadHistoryOwnerRow[] = [];
  if (anyReceiver) {
    for (let i = 0; i < leadIds.length; i += PREVIOUS_OWNER_CHUNK) {
      const chunk = leadIds.slice(i, i + PREVIOUS_OWNER_CHUNK);
      const { data, error } = await fetchAllRows(
        () =>
          supabase
            .from("lead_history")
            .select("lead_id, employee_id, assigned_at", { count: "exact" })
            .eq("is_active", false)
            .in("lead_id", chunk)
            .order("id"),
        { anomalyContext: { supabase, source: "recycle-stale-leads:previousOwners" } }
      );
      // One failed chunk = the whole list counts as not loaded, exactly like one failed page today.
      if (error) return { owners: new Map(), loaded: new Set(), error };
      rows.push(...data);
      chunk.forEach((id) => loaded.add(id));
    }
  }
  return { owners: buildPreviousOwnerEndTimes(rows, activeAssignedAtByLead), loaded, error: null };
}

export type RecycleReadsMode = "off" | "shadow" | "on";

// Anything else (setting missing, null, a typo) = off.
export function recycleReadsMode(value: unknown): RecycleReadsMode {
  return value === "shadow" || value === "on" ? value : "off";
}

export function groupNotInterested(rows: readonly { lead_id: string; assigned_at: string }[]): Map<string, number[]> {
  const byLead = new Map<string, number[]>();
  for (const row of rows) byLead.set(row.lead_id, [...(byLead.get(row.lead_id) || []), new Date(row.assigned_at).getTime()]);
  return byLead;
}

// Shadow: the old answers against the new ones. Numbers only, no lead ids. A result saved between the two reads can
// count as a difference once; a real one comes back every sweep.
// deno-lint-ignore no-explicit-any
export async function compareSweepReads(p: {
  supabase: any;
  leads: any[];
  newNotInterested: { data: any[]; error: any };
  statusOf: (lead: any, activeHistory: any, ni: Map<string, number[]>) => { notInterestedCount: number; slaStatus: string };
  activeAssignedAtByLead: Map<string, string | null | undefined>;
  anyReceiver: boolean;
  oldNotInterested: Map<string, number[]>;
  oldPreviousOwners: Map<string, Map<string, number>> | null;
}): Promise<{ failed?: string; differences: number; leads: number; niCount: number; status: number; ownerLeads: number; previousOwners: number }> {
  const out = { differences: 0, leads: 0, niCount: 0, status: 0, ownerLeads: 0, previousOwners: 0 };
  if (p.newNotInterested.error) return { failed: "notInterested", ...out };
  const ni = groupNotInterested(p.newNotInterested.data);
  const ids: string[] = [];
  for (const lead of p.leads) {
    const active = lead.lead_history[0];
    if (!active) continue;
    const was = p.statusOf(lead, active, p.oldNotInterested);
    const now = p.statusOf(lead, active, ni);
    out.leads += 1;
    if (was.notInterestedCount !== now.notInterestedCount) out.niCount += 1;
    if (was.slaStatus !== now.slaStatus) out.status += 1;
    if (OWNER_PICK_STATUSES.has(now.slaStatus)) ids.push(lead.id);
  }
  out.differences = out.niCount + out.status;
  if (!p.oldPreviousOwners) return { failed: "oldPreviousOwners", ...out };
  const prev = await readPreviousOwners(p.supabase, ids, p.activeAssignedAtByLead, p.anyReceiver);
  if (prev.error) return { failed: "previousOwners", ...out };
  const flat = (m?: Map<string, number>) => JSON.stringify([...(m ?? [])]);
  for (const id of prev.loaded) {
    out.ownerLeads += 1;
    if (flat(p.oldPreviousOwners.get(id)) !== flat(prev.owners.get(id))) out.previousOwners += 1;
  }
  out.differences += out.previousOwners;
  return out;
}

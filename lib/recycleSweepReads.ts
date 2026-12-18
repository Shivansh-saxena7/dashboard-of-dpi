// Recycle sweep, smaller reads (2026-12-18). NOT USED ANYWHERE YET: the live sweep
// (supabase/functions/recycle-stale-leads/index.ts) is unchanged. Compared with it offline by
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

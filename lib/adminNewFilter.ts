// Admin Leads "New" (2026-12-09, user-approved): New = not touched yet in the current assignment, the employee
// "untouched" rule as far as a plain PostgREST filter can say it (no SQL, no view): no call, no call tap, no
// WhatsApp, no result on the active lead_history row. Not included yet (needs SQL): the "last_activity_at within
// 2 s of assigned_at" part, so a lead with only a note or a board move still shows here.
// The page's select embeds lead_history!inner and filters lead_history.is_active = true, so these filters pick
// the parent leads by their active assignment row.
export const ADMIN_NEW_LABEL = "New (not touched yet)";

type Filterable<Q> = { or(filters: string, opts?: { referencedTable?: string }): Q; is(column: string, value: null): Q };

export function applyAdminNewFilter<Q extends Filterable<Q>>(q: Q): Q {
  return q
    .or("call_count.is.null,call_count.eq.0", { referencedTable: "lead_history" })
    .is("lead_history.first_call_at", null)
    .is("lead_history.first_whatsapp_at", null)
    .is("lead_history.outcome_at", null)
    .is("lead_history.last_call_click_at", null);
}

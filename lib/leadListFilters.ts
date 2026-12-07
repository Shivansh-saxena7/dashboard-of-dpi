// Leads-list filters for the Admin WhatsApp message links (2026-12-03). Pure; lib/employeeHome.ts stays unchanged.
//   ?filter=reminder-overdue  late follow-ups whose reminder is overdue: missed yesterday, or the latest reminder the
//                             employee set on the lead is already past
//   ?filter=no-activity       late follow-ups with no reminder set: no activity for 3+ working days
//   (late = isMissedReminder || isFollowUpOverdue, the Employee Home rule; the two filters split it, each lead in one,
//    and ?filter=followup-overdue stays as it was)
//   ?filter=not-called-again  the Work Report's stuck-leads rule (view public.stuck_leads): LEAD, not terminal,
//                             NOT_CONNECTED, called once, that call 3+ days ago; also not paused and still in Leads
// The same rules AND the same de-duplication give the WhatsApp message's block counts (lib/pendingGroups.ts
// exclusiveSets), so list count = block count. Other filters (followup-overdue, pending-result, ...) are unchanged.
import { isFollowUpOverdue, isMissedReminder, isQueueable, type HomeLead } from "./employeeHome.ts";
import type { WorkingCalendar } from "./workingCalendar.ts";
import { exclusiveSets, NO_LISTS } from "./pendingGroups.ts";
import type { WaKind } from "./whatsappNotify.ts";

export type ExtraFilter = "reminder-overdue" | "no-activity" | "not-called-again";
export const EXTRA_FILTER_LABELS: Record<ExtraFilter, string> = {
  "reminder-overdue": "Reminders overdue",
  "no-activity": "No activity for 3+ days",
  "not-called-again": "Not called again"
};
export function extraFilterFromParam(value: string | null | undefined): ExtraFilter | null {
  return value && Object.prototype.hasOwnProperty.call(EXTRA_FILTER_LABELS, value) ? (value as ExtraFilter) : null;
}

export const NOT_CALLED_AGAIN_MS = 3 * 24 * 60 * 60 * 1000;
// is_lead_terminal(): JUNK, or CONVERTED + BOOKING
const terminal = (status: string | null | undefined, stage: string | null | undefined) => status === "JUNK" || (status === "CONVERTED" && stage === "BOOKING");
export function isNotCalledAgain(lead: HomeLead, now: number = Date.now()): boolean {
  const h = lead.lead_history?.[0];
  if (!h || terminal(lead.status, lead.board_stage) || lead.status !== "NOT_CONNECTED" || (h.call_count ?? 0) !== 1) return false;
  const click = h.last_call_click_at ? Date.parse(h.last_call_click_at) : NaN;
  if (!Number.isFinite(click) || now - click < NOT_CALLED_AGAIN_MS) return false;
  const paused = h.paused_until ? Date.parse(h.paused_until) > now : false;
  return !paused && (lead.board_stage || "LEADS") === "LEADS";
}

export interface ExtraFilterContext {
  calendar: WorkingCalendar | null;
  missed?: Map<string, number>;
  reminded?: Set<string>; // leads whose latest reminder set by this employee is already past
  now?: number;
}
// Late the way the Employee Home counts it: only a lead it would queue (not paused, closed or booked).
export function isLateFollowUp(lead: HomeLead, ctx: ExtraFilterContext): boolean {
  return isQueueable(lead, ctx.now ?? Date.now()) && (isMissedReminder(lead, ctx.missed) || isFollowUpOverdue(lead, ctx.calendar));
}
// Exclusive like the message (2026-12-07): the same exclusiveSets() de-duplication, so a lead that the message counts
// in an earlier block (calls need a result > recycle tomorrow > reminder overdue > not called again > no activity) is
// left out here too; list count = block count.
const FILTER_KIND: Record<ExtraFilter, WaKind> = { "reminder-overdue": "reminder_overdue", "not-called-again": "not_called_again", "no-activity": "no_activity" };
export function extraFilterLeads<T extends HomeLead>(leads: T[], filter: ExtraFilter, ctx: ExtraFilterContext): T[] {
  const now = ctx.now ?? Date.now();
  const lists = { ...NO_LISTS,
    not_called_again: leads.filter((l) => isNotCalledAgain(l, now)).map((l) => l.id),
    missed: leads.filter((l) => isMissedReminder(l, ctx.missed)).map((l) => l.id),
    reminded: leads.filter((l) => Boolean(ctx.reminded?.has(l.id))).map((l) => l.id) };
  const keep = new Set(exclusiveSets(leads, lists, ctx.calendar, now).sets[FILTER_KIND[filter]]);
  return leads.filter((l) => keep.has(l.id));
}

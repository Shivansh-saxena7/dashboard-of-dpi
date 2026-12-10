// Live pending work -> WhatsApp message groups (2026-12-03 v3). Pure (no React, no database), so the page and the
// build guard run the very same code. Input: one member of get_admin_employee_pending (lead ids per block, plus the
// lead fields the Employee Home helpers need). Rules, all from the Employee Home helpers (lib/employeeHome.ts):
//   calls need a result = isQueueable + isPendingResult, minus calls under 30 minutes old (grace: result being saved)
//   recycle tomorrow    = recyclingTomorrowCutoffFor (working calendar)
//   late follow-ups     = missed reminders + isFollowUpOverdue among queueable leads (the Home rule), split by why: reminder overdue (missed yesterday, or
//                         its latest reminder is past) / no activity for 3+ days (no reminder set, not NOT_INTERESTED)
//   follow-up due       = today's reminders that are not late (the Home rule)
//   new leads           = the Home queue's "NEW" items (untouched, not already in the queue for another reason)
//   not called again / snooze / visits / data (last 7 days) = the function's own lists
// Each lead is in ONE group only (exclusiveSets; the leads-list filters use it too), in this priority: calls need a result > recycle tomorrow > reminder overdue >
// not called again > no activity 3+ days > follow-up due > snooze ends > visits > new leads > data.
import { isFollowUpOverdue, isPendingResult, isQueueable, queueOrder, recyclingTomorrowCutoffFor, type HomeLead } from "./employeeHome.ts";
import type { WaKind } from "./whatsappNotify.ts";
import { skipsInactivityLate } from "./inactivityLate.ts";

export const RESULT_GRACE_MS = 30 * 60 * 1000;
type SlaRow = [string, string | null, string | null, string | null, number | null, boolean | null, string | null, string | null, string | null, string | null, string | null, number | null, string | null, string | null, string | null];
export interface PendingMember {
  employee_id: string;
  name: string | null;
  on_leave: boolean;
  not_called_again: string[];
  new_data: string[];
  due: [string, string][];
  missed: string[];
  reminded: string[];
  snooze: string[];
  visits: string[];
  sla: SlaRow[];
}
export type PendingGroup = { kind: WaKind; count: number; leadId: string | null; dueAt?: number };
type Calendar = Parameters<typeof isFollowUpOverdue>[1];

// The v3 shape (an older function lacks these lists and must not be used: the page shows "unavailable" instead).
export function isPendingMemberV3(m: unknown): m is PendingMember {
  const x = m as Record<string, unknown>;
  return Boolean(x) && typeof x.on_leave === "boolean" && ["not_called_again", "new_data", "due", "missed", "reminded", "snooze", "visits", "sla"].every((k) => Array.isArray(x[k]));
}

export function slaLead(r: SlaRow): HomeLead {
  const [id, status, board_stage, sla_deadline, recycle_count, is_personal_lead, paused_until, last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at, first_call_at, first_whatsapp_at] = r;
  return { id, status, board_stage, sla_deadline, recycle_count, is_personal_lead,
    lead_history: [{ paused_until, last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at, first_call_at, first_whatsapp_at }] } as unknown as HomeLead;
}

// Every block's lead set BEFORE de-duplication, each exactly as the Employee Home counts it (pendingAll has no grace).
export function rawSets(m: PendingMember, calendar: Calendar, now: number = Date.now()) {
  return rawSetsFor(m.sla.map(slaLead), m, calendar, now);
}

// The function's own id lists (everything except the lead rows).
export type PendingLists = Pick<PendingMember, "not_called_again" | "new_data" | "due" | "missed" | "reminded" | "snooze" | "visits">;
export const NO_LISTS: PendingLists = { not_called_again: [], new_data: [], due: [], missed: [], reminded: [], snooze: [], visits: [] };

// Same as rawSets, from any lead objects (the message's rows, or the leads list's own leads).
export function rawSetsFor(leads: HomeLead[], m: PendingLists, calendar: Calendar, now: number = Date.now()) {
  const dueAt = new Map(m.due.map(([id, at]) => [id, Date.parse(at)]));
  const missedAt = new Map(m.missed.map((id) => [id, now]));
  // The Home counts late / due only among leads it would queue (not paused, not closed, not booked).
  const open = new Set(leads.filter((l) => isQueueable(l, now)).map((l) => l.id));
  const overdue = leads.filter((l) => open.has(l.id) && isFollowUpOverdue(l, calendar)).map((l) => l.id);
  const late = new Set([...m.missed.filter((id) => open.has(id)), ...overdue]);
  const remSet = new Set([...m.missed, ...m.reminded]);
  // No activity = inactivity-only late, never NOT_INTERESTED (lib/inactivityLate.ts); reminder blocks keep every lead.
  const noLate = new Set(leads.filter(skipsInactivityLate).map((l) => l.id));
  const pendingAll = leads.filter((l) => isQueueable(l, now) && isPendingResult(l));
  const click = (l: HomeLead) => Date.parse(l.lead_history?.[0]?.last_call_click_at ?? "");
  const queue = queueOrder(leads, { calendar, reminders: dueAt, missed: missedAt, now });
  return {
    pendingAll: pendingAll.map((l) => l.id),
    no_result: pendingAll.filter((l) => !(now - click(l) < RESULT_GRACE_MS)).map((l) => l.id),
    recycle_tomorrow: leads.filter((l) => recyclingTomorrowCutoffFor(l, calendar, now) !== null).map((l) => l.id),
    late: Array.from(late),
    reminder_overdue: Array.from(late).filter((id) => remSet.has(id)),
    no_activity: Array.from(late).filter((id) => !remSet.has(id) && !noLate.has(id)),
    not_called_again: m.not_called_again,
    followups_due: m.due.map(([id]) => id).filter((id) => open.has(id) && !late.has(id)),
    snooze_today: m.snooze,
    visits_today: m.visits,
    assigned: queue.filter((q) => q.reason === "NEW").map((q) => q.lead.id),
    assigned_data: m.new_data,
    dueAt
  };
}

export const PRIORITY: WaKind[] = ["no_result", "recycle_tomorrow", "reminder_overdue", "not_called_again", "no_activity", "followups_due", "snooze_today", "visits_today", "assigned", "assigned_data"];

// THE de-duplication (one place): each lead in its first PRIORITY block only. The message blocks and the leads-list
// filters (lib/leadListFilters.ts) both use this, so a list's count always equals its block's count.
export function exclusiveSets(leads: HomeLead[], m: PendingLists, calendar: Calendar, now: number = Date.now()) {
  const r = rawSetsFor(leads, m, calendar, now) as unknown as Record<string, string[]> & { dueAt: Map<string, number> };
  const seen = new Set<string>();
  const sets = {} as Record<WaKind, string[]>;
  for (const kind of PRIORITY) {
    sets[kind] = (r[kind] ?? []).filter((id) => !seen.has(id));
    sets[kind].forEach((id) => seen.add(id));
  }
  return { sets, dueAt: r.dueAt };
}

// The message groups: each lead in one group only (first in PRIORITY), count > 0 only.
export function pendingGroups(m: PendingMember, calendar: Calendar, now: number = Date.now()): PendingGroup[] {
  const { sets, dueAt } = exclusiveSets(m.sla.map(slaLead), m, calendar, now);
  const out: PendingGroup[] = [];
  for (const kind of PRIORITY) {
    const ids = sets[kind];
    if (ids.length === 0) continue;
    const one = ids.length === 1 ? ids[0] : null;
    out.push({ kind, count: ids.length, leadId: one, ...(kind === "followups_due" && one ? { dueAt: dueAt.get(one) } : {}) });
  }
  return out;
}

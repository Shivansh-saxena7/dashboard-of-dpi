// Inactivity-based "late" (2026-12-10, owner-approved a1): the one display rule for "no activity for 3+ days" in the
// WhatsApp message (pendingGroups), the Employee Home "Late follow-ups" (homeV3) and the leads list
// (?filter=no-activity / followup-overdue). A NOT_INTERESTED lead is never late for inactivity: the system waits on it
// (cooldown, then recycle), so it is not the employee's pending work, on any day. Display only: calculateSLAStatus,
// the recycle sweep and isFollowUpOverdue itself are unchanged, and the lead still shows in the normal list / search.
// Reminder-based blocks (missed or overdue reminders, follow-ups due) and pending results are not affected.
import { isFollowUpOverdue, type HomeLead } from "./employeeHome.ts";
import type { WorkingCalendar } from "./workingCalendar.ts";

export const NO_INACTIVITY_LATE_STATUSES = ["NOT_INTERESTED"];

export function skipsInactivityLate(lead: Pick<HomeLead, "status">): boolean {
  return NO_INACTIVITY_LATE_STATUSES.includes(lead.status);
}

// The leads list's ?filter=followup-overdue (the Home "Late follow-ups" link): the Home filter's leads, minus the same skips.
export function withoutInactivitySkips<T extends Pick<HomeLead, "status">>(leads: T[], filter: string | null): T[] {
  return filter === "followup-overdue" ? leads.filter((lead) => !skipsInactivityLate(lead)) : leads;
}

export function isInactivityLate(lead: HomeLead, calendar: WorkingCalendar | null): boolean {
  return !skipsInactivityLate(lead) && isFollowUpOverdue(lead, calendar);
}

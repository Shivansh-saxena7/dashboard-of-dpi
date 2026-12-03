// WhatsApp from the Admin notification panel (2026-12-03): pure helpers, no database access.
// - kindOf(type): which message a notification type gets.
// - messageFor / combinedMessage: English text with counts and a deep link; never a customer name or number.
// - linkFor: the employee's page on the production domain (an existing list filter, or the one lead when there is
//   exactly one); filters are the ones the leads list already understands.
// - normalizeWhatsApp: 10 digits starting 6-9 (a leading +91 / 91 / 0 is accepted) -> "91XXXXXXXXXX".
// - waLink: https://wa.me/<number>?text=<encoded>.
import { firstName } from "./homeV3.ts";

export const APP_ORIGIN = "https://dashboard.divyapadma.com";

export type WaKind =
  | "assigned"
  | "assigned_data"
  | "followups_due"
  | "followups_late"
  | "no_result"
  | "recycle_tomorrow"
  | "recycle_today"
  | "snooze_today"
  | "visits_today"
  | "attention"
  | "leave_approved"
  | "leave_rejected"
  | "general";

const TYPE_KIND: Record<string, WaKind> = {
  LEAD_ASSIGNED: "assigned",
  DATA_ASSIGNED: "assigned_data",
  LEAD_REMINDER: "followups_due",
  SLA_WARNING: "attention",
  CALL_OUTCOME_MISSING: "no_result",
  STATUS_UPDATE_NO_CONTACT_CLICK: "no_result",
  RECYCLE_TOMORROW: "recycle_tomorrow",
  PAUSE_EXPIRY_WARNING: "snooze_today",
  PAUSE_EXPIRED: "snooze_today",
  CATCHER_LEAD_VISIT: "visits_today",
  VISIT_VERIFICATION_OVERDUE: "visits_today",
  LEAVE_APPROVED: "leave_approved",
  LEAVE_REJECTED: "leave_rejected"
};
export function kindOf(type: string | null | undefined): WaKind {
  return TYPE_KIND[type ?? ""] ?? "general";
}

// Existing list filters (components/LeadList.tsx, lib/employeeHome.ts HOME_FILTER_LABELS).
const LIST: Record<WaKind, string> = {
  assigned: "/leads?filter=new",
  assigned_data: "/data",
  followups_due: "/leads?filter=reminders-today",
  followups_late: "/leads?filter=followup-overdue",
  no_result: "/leads?filter=pending-result",
  recycle_tomorrow: "/leads?filter=recycling-tomorrow",
  recycle_today: "/leads",
  snooze_today: "/leads?filter=snooze-ends-today",
  visits_today: "/leads?filter=visits-today",
  attention: "/",
  leave_approved: "/",
  leave_rejected: "/",
  general: "/"
};
const ONE_LEAD_KINDS: WaKind[] = ["assigned", "assigned_data", "followups_due", "followups_late", "no_result", "recycle_tomorrow", "recycle_today", "snooze_today", "visits_today", "attention"];

export function linkFor(kind: WaKind, count: number, leadId?: string | null): string {
  if (count === 1 && leadId && ONE_LEAD_KINDS.includes(kind)) return `${APP_ORIGIN}${kind === "assigned_data" ? "/data" : "/leads"}?openLead=${encodeURIComponent(leadId)}`;
  return `${APP_ORIGIN}${LIST[kind] ?? "/"}`;
}

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);
// One line of text per kind (used alone, and as a line of the combined message).
export function lineFor(kind: WaKind, n: number): string {
  switch (kind) {
    case "assigned": return `${n} new ${s(n, "lead", "leads")} assigned to you. Please call ${s(n, "it", "them")} today.`;
    case "assigned_data": return `${n} new data ${s(n, "record", "records")} assigned to you. Please call today.`;
    case "followups_due": return `${n} ${s(n, "follow-up is", "follow-ups are")} due today. Please call on time.`;
    case "followups_late": return `${n} ${s(n, "follow-up is", "follow-ups are")} late. Please clear ${s(n, "it", "them")} first.`;
    case "no_result": return `${n} ${s(n, "call has", "calls have")} no result saved. Please save the result.`;
    case "recycle_tomorrow": return `${n} ${s(n, "lead goes", "leads go")} back to the pool tomorrow if not worked. Please call today.`;
    case "recycle_today": return `${n} ${s(n, "lead goes", "leads go")} back to the pool today if not worked. Please call now.`;
    case "snooze_today": return `Snooze ends today for ${n} ${s(n, "lead", "leads")}. Please call ${s(n, "it", "them")}.`;
    case "visits_today": return `${n} site ${s(n, "visit", "visits")} today. Please check the details.`;
    case "attention": return `${n} ${s(n, "lead needs", "leads need")} your attention. Please check.`;
    case "leave_approved": return "Your leave has been approved.";
    case "leave_rejected": return "Your leave request was not approved. Please talk to HR.";
    default: return `You have ${n} ${s(n, "update", "updates")} in the dashboard.`;
  }
}
export function greetingFor(employeeName: string | null | undefined): string {
  const f = firstName(employeeName);
  return f ? `Hi ${f},` : "Hi,";
}
export function messageFor(employeeName: string | null | undefined, kind: WaKind, n: number, leadId?: string | null): string {
  return `${greetingFor(employeeName)} ${lineFor(kind, n)}\n${linkFor(kind, n, leadId)}`;
}
// All of one employee's open items in one message: one line + link per kind, worst first.
const ORDER: WaKind[] = ["followups_late", "no_result", "recycle_today", "recycle_tomorrow", "attention", "followups_due", "snooze_today", "visits_today", "assigned", "assigned_data", "leave_approved", "leave_rejected", "general"];
export function combinedMessage(employeeName: string | null | undefined, groups: { kind: WaKind; count: number; leadId?: string | null }[]): string {
  const merged = new Map<WaKind, { count: number; leadId: string | null }>();
  for (const g of groups) {
    const m = merged.get(g.kind);
    merged.set(g.kind, m ? { count: m.count + g.count, leadId: null } : { count: g.count, leadId: g.leadId ?? null });
  }
  const lines = ORDER.filter((k) => merged.has(k)).map((k) => {
    const m = merged.get(k)!;
    return `- ${lineFor(k, m.count)}\n  ${linkFor(k, m.count, m.leadId)}`;
  });
  return `${greetingFor(employeeName)} today's updates:\n${lines.join("\n")}`;
}

export const NUMBER_ERROR = "Enter a 10-digit mobile number starting with 6, 7, 8 or 9.";
export function normalizeWhatsApp(input: string | null | undefined): { ok: true; number: string } | { ok: false; error: string } {
  const d = (input ?? "").replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? { ok: true, number: `91${ten}` } : { ok: false, error: NUMBER_ERROR };
}
// "+91 98765 43210" for showing a stored number to the admin.
export function displayNumber(stored: string): string {
  const ten = stored.replace(/^91/, "");
  return `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
}
export function waLink(number: string, text: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

// IST calendar day key, used to count today's notifications of one kind for one employee.
export function istDay(iso: string): string {
  return new Date(Date.parse(iso) + 5.5 * 3600e3).toISOString().slice(0, 10);
}
export type WaNotification = { id: string | number; employee_id?: string | null; employee_name?: string | null; type?: string | null; created_at: string; related_lead_id?: string | null };
// Today's (IST) notifications of this row's employee and kind: the count for the row's message.
export function rowCount(row: WaNotification, all: WaNotification[]): number {
  const k = kindOf(row.type), d = istDay(row.created_at);
  return Math.max(1, all.filter((n) => n.employee_id === row.employee_id && kindOf(n.type) === k && istDay(n.created_at) === d).length);
}
// One employee's notifications from the row's IST day, grouped by kind, for "Send all".
export function employeeGroups(employeeId: string, all: WaNotification[], day: string): { kind: WaKind; count: number; leadId: string | null }[] {
  const by = new Map<WaKind, { count: number; leadId: string | null }>();
  for (const n of all) {
    if (n.employee_id !== employeeId || istDay(n.created_at) !== day) continue;
    const k = kindOf(n.type), m = by.get(k);
    by.set(k, m ? { count: m.count + 1, leadId: null } : { count: 1, leadId: n.related_lead_id ?? null });
  }
  return Array.from(by, ([kind, v]) => ({ kind, ...v }));
}

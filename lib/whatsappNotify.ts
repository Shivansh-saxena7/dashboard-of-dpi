// WhatsApp from the Admin notification panel (2026-12-03): pure helpers, no database access.
// - messageFor / combinedMessage: the branded message (company heading, greeting + "as of" time, one block per kind
//   with a count, sign-off); counts and links only, never a customer name or number; never says "today".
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
  | "reminder_overdue"
  | "no_activity"
  | "not_called_again"
  | "no_result"
  | "recycle_tomorrow"
  | "recycle_today"
  | "snooze_today"
  | "visits_today"
  | "attention"
  | "leave_approved"
  | "leave_rejected"
  | "general";

// Existing list filters (components/LeadList.tsx, lib/employeeHome.ts HOME_FILTER_LABELS).
const LIST: Record<WaKind, string> = {
  assigned: "/leads?filter=new",
  assigned_data: "/data",
  followups_due: "/leads?filter=reminders-today",
  reminder_overdue: "/leads?filter=reminder-overdue",
  no_activity: "/leads?filter=no-activity",
  not_called_again: "/leads?filter=not-called-again",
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
const ONE_LEAD_KINDS: WaKind[] = ["assigned", "assigned_data", "followups_due", "reminder_overdue", "no_activity", "not_called_again", "no_result", "recycle_tomorrow", "recycle_today", "snooze_today", "visits_today", "attention"];

export function linkFor(kind: WaKind, count: number, leadId?: string | null): string {
  if (count === 1 && leadId && ONE_LEAD_KINDS.includes(kind)) return `${APP_ORIGIN}${kind === "assigned_data" ? "/data" : "/leads"}?openLead=${encodeURIComponent(leadId)}`;
  return `${APP_ORIGIN}${LIST[kind] ?? "/"}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
// One block per kind: emoji + bold heading with the count, a short "Please ..." line, then the link on its own line.
// The message goes out several times a day, so no wording says "today".
// The Work Report's stuck-leads rule (view public.stuck_leads): not connected, called once, that call 3+ days ago.
export const NOT_CALLED_AGAIN_DAYS = 3;
export type WaBlock = { emoji: string; heading: string; please: string; link: string };
export function blockFor(kind: WaKind, n: number, leadId?: string | null, dueAt?: number): WaBlock {
  const link = linkFor(kind, n, leadId);
  const it = plural(n, "it", "them");
  switch (kind) {
    case "not_called_again": return { emoji: "🔁", heading: `${n} ${plural(n, "lead", "leads")} not called again`, please: `${plural(n, "This lead was", "These were")} not connected ${NOT_CALLED_AGAIN_DAYS}+ days ago. Please call again`, link };
    case "no_result": return { emoji: "📞", heading: `${n} ${plural(n, "call needs", "calls need")} a result`, please: "Please save the result", link };
    case "assigned": return { emoji: "🆕", heading: `${n} new ${plural(n, "lead", "leads")}`, please: `Please call ${plural(n, "this lead", "these leads")}`, link };
    case "assigned_data": return { emoji: "📋", heading: `${n} new data ${plural(n, "record", "records")} (last 7 days)`, please: "Please start calling", link };
    case "followups_due": return { emoji: "⏰", heading: `${n} ${plural(n, "follow-up", "follow-ups")} due`, please: n === 1 && dueAt !== undefined && Number.isFinite(dueAt) ? `Due at ${istClock(dueAt)}. Please call on time` : "Please call on time", link };
    // Late follow-ups, split by why they are late (each lead in one block only; together = the Home's late count):
    case "reminder_overdue": return { emoji: "⚠️", heading: `${n} ${plural(n, "reminder", "reminders")} overdue`, please: "Please call or set a new reminder", link };
    case "no_activity": return { emoji: "⏳", heading: `${n} ${plural(n, "lead", "leads")} with no activity for 3+ days`, please: "Please call or update the status", link };
    case "recycle_tomorrow": return { emoji: "♻️", heading: `${n} ${plural(n, "lead recycles", "leads recycle")} tomorrow`, please: `Please work ${it} before ${plural(n, "it goes", "they go")} back to the pool`, link };
    case "recycle_today": return { emoji: "♻️", heading: `${n} ${plural(n, "lead is", "leads are")} about to recycle`, please: `Please call ${it} now`, link };
    case "snooze_today": return { emoji: "💤", heading: `Snooze ends for ${n} ${plural(n, "lead", "leads")}`, please: `Please call ${it} back`, link };
    case "visits_today": return { emoji: "📍", heading: `${n} site ${plural(n, "visit", "visits")} scheduled`, please: "Please check the details", link };
    case "attention": return { emoji: "🔔", heading: `${n} ${plural(n, "lead needs", "leads need")} attention`, please: "Please check", link };
    case "leave_approved": return { emoji: "✅", heading: "Leave approved", please: "Please check the details", link };
    case "leave_rejected": return { emoji: "❌", heading: "Leave not approved", please: "Please talk to HR", link };
    default: return { emoji: "📌", heading: `${n} ${plural(n, "update", "updates")}`, please: "Please check the dashboard", link };
  }
}

export const COMPANY_HEADING = "🏡 *Divya Padma Infosystem LLP*";
export const DIVIDER = "━".repeat(18);
export const SIGN_OFF = "Thank you, DPI CRM 🙏";
const IST_MS = 5.5 * 3600e3;
// 5-12 morning, 12-17 afternoon, otherwise evening (IST, at the moment the admin opens the message).
export function greetingWord(now: number): string {
  const h = new Date(now + IST_MS).getUTCHours();
  return h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 17 ? "Good afternoon" : "Good evening";
}
// "2:05 PM" (IST).
export function istClock(now: number): string {
  const d = new Date(now + IST_MS);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
// The whole message: company heading once, greeting + "as of" time, one block per kind with a count above 0, sign-off
// once. "" when nothing is pending (the caller then offers no message).
export function composeMessage(employeeName: string | null | undefined, blocks: WaBlock[], now: number): string {
  if (blocks.length === 0) return "";
  const f = firstName(employeeName);
  const body = blocks.map((b) => `${b.emoji} *${b.heading}*\n${b.please}\n👉 ${b.link}`).join("\n\n");
  return `${COMPANY_HEADING}\n${DIVIDER}\n${greetingWord(now)}${f ? `, ${f}` : ""} 👋\nYour pending work as of *${istClock(now)}*\n\n${body}\n\n${DIVIDER}\n${SIGN_OFF}`;
}
// All of one employee's open items in one message, one block per kind, in the de-duplication priority
// (lib/pendingGroups.ts PRIORITY), kinds merged.
const ORDER: WaKind[] = ["no_result", "recycle_tomorrow", "reminder_overdue", "no_activity", "not_called_again", "recycle_today", "attention", "followups_due", "snooze_today", "visits_today", "assigned", "assigned_data", "leave_approved", "leave_rejected", "general"];
export function combinedMessage(employeeName: string | null | undefined, groups: { kind: WaKind; count: number; leadId?: string | null; dueAt?: number }[], now: number): string {
  const merged = new Map<WaKind, { count: number; leadId: string | null; dueAt?: number }>();
  for (const g of groups) {
    if (g.count <= 0) continue;
    const m = merged.get(g.kind);
    merged.set(g.kind, m ? { count: m.count + g.count, leadId: null } : { count: g.count, leadId: g.leadId ?? null, dueAt: g.dueAt });
  }
  return composeMessage(employeeName, ORDER.filter((k) => merged.has(k)).map((k) => blockFor(k, merged.get(k)!.count, merged.get(k)!.leadId, merged.get(k)!.dueAt)), now);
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

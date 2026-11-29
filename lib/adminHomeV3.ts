// Admin Home v3 (2026-11-29): pure helpers for the "control room" look. Every number comes from the existing Admin Home
// hooks (useAdminHome, useAdminToday, useAdminEngine, useAdminSales); these functions only pick, sort and word them.
import { needsActionRows, TEAM_STATE_VIEW, type ActionRow, type NeedsActionInput, type TeamMember } from "./adminHome.ts";

export { greeting } from "./homeV3.ts";

// One list for "Needs your action": the existing rows (worst first), nothing added or counted twice.
export function actionQueue(input: NeedsActionInput): ActionRow[] {
  return needsActionRows(input);
}

export type TeamSortKey = "status" | "name" | "leads" | "overdue" | "untouched";
export interface TeamRow {
  member: TeamMember;
  word: string;
  severity: string;
  leads: number | null;
  overdue: number | null;
  untouched: number | null;
}
const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2, ok: 3, mute: 4 };

// Team today rows. Default order = the existing one (who needs a look first); other sorts on the same data.
export function teamRows(members: TeamMember[], workload: Map<string, { leads: number; overdue: number; untouched: number }> | null, sort: TeamSortKey): TeamRow[] {
  const rows = members.map((m) => {
    const v = TEAM_STATE_VIEW[m.state];
    // Once the workload is loaded, an employee with no open leads has 0 / 0 / 0.
    const w = workload ? workload.get(m.id) ?? { leads: 0, overdue: 0, untouched: 0 } : null;
    return { member: m, word: v.word, severity: v.severity, leads: w ? w.leads : null, overdue: w ? w.overdue : null, untouched: w ? w.untouched : null };
  });
  if (sort === "status") return rows; // already ordered by lib/adminHome.ts (not started, late, grace, ...)
  if (sort === "name") return [...rows].sort((a, b) => a.member.name.localeCompare(b.member.name));
  return [...rows].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));
}

export function teamSummary(members: TeamMember[]): { onShift: number; total: number; notStarted: number; onLeave: number } {
  return {
    onShift: members.filter((m) => m.state === "ON_SHIFT" || m.state === "IN_GRACE" || m.state === "LATE").length,
    total: members.length,
    notStarted: members.filter((m) => m.state === "NOT_STARTED").length,
    onLeave: members.filter((m) => m.state === "ON_LEAVE").length
  };
}

// Preview / local only (never the live domain): ?home=a1 shows the previous Admin Home, to compare.
export function adminHomeVariantFromUrl(search: string, hostname: string, remembered: string | null = null): "v3" | "a1" {
  const preview = hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".vercel.app");
  if (!preview) return "v3";
  const asked = new URLSearchParams(search).get("home");
  if (asked === "a1" || asked === "v3") return asked;
  return remembered === "a1" ? "a1" : "v3";
}
export const ADMIN_HOME_VARIANT_KEY = "admin-home-variant:v1";

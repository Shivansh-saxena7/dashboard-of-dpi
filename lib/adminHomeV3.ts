// Admin Home v3 (2026-11-29): pure helpers for the "control room" look. Every number comes from the existing Admin Home
// hooks (useAdminHome, useAdminToday, useAdminEngine, useAdminSales); these functions only pick, sort and word them.
import { needsActionRows, TEAM_STATE_VIEW, type ActionRow, type NeedsActionInput, type TeamMember } from "./adminHome.ts";

export { greeting, firstName } from "./homeV3.ts";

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

// ---- Round 2 (2026-11-29): team live board + KPI tiles, one source each ----
// Numbers per employee: calls / results / pending from get_admin_team_today (null when it is not there), late /
// untouched from the existing workload read (null until loaded). Hero KPIs are sums of exactly these rows.
export type BoardFilter = "all" | "on_shift" | "late" | "not_started" | "on_leave";
export type BoardSort = "attention" | "name" | "calls" | "pending" | "missed" | "late";
export interface BoardRow {
  member: TeamMember;
  word: string;
  severity: string;
  ring: "green" | "amber" | "grey";
  calls: number | null;
  results: number | null;
  pending: number | null;
  missed: number | null;
  late: number | null;
  untouched: number | null;
  leads: number | null;
  attention: boolean;
}
type Workload = Map<string, { leads: number; overdue: number; untouched: number }> | null;
type TeamNumbers = { employee_id: string; calls: [number, number]; results: [number, number]; pending: number; missed?: number }[] | null;

// On shift = started the shift today, on time or late (the same rule as the old Home); in grace = not started yet.
// The hero tile, the board header and the filter chips all count from this one map.
const FILTER_STATES: Record<Exclude<BoardFilter, "all">, string[]> = {
  on_shift: ["ON_SHIFT", "LATE"],
  late: ["LATE"],
  not_started: ["NOT_STARTED", "NOT_STARTED_YET"],
  on_leave: ["ON_LEAVE", "DAY_OFF"]
};

export function boardRows(members: TeamMember[], workload: Workload, numbers: TeamNumbers, filter: BoardFilter = "all", sort: BoardSort = "attention"): BoardRow[] {
  const byId = new Map((numbers ?? []).map((n) => [n.employee_id, n]));
  const rows: BoardRow[] = members.map((m) => {
    const v = TEAM_STATE_VIEW[m.state];
    const n = numbers ? byId.get(m.id) : undefined;
    const w = workload ? workload.get(m.id) ?? { leads: 0, overdue: 0, untouched: 0 } : null;
    const calls = numbers ? n?.calls[0] ?? 0 : null;
    const pending = numbers ? n?.pending ?? 0 : null;
    const missed = numbers ? n?.missed ?? 0 : null;
    const late = w ? w.overdue : null;
    return {
      member: m,
      word: v.word,
      severity: v.severity,
      ring: m.state === "ON_SHIFT" ? "green" : m.state === "LATE" || m.state === "NOT_STARTED" ? "amber" : "grey",
      calls,
      results: numbers ? n?.results[0] ?? 0 : null,
      pending,
      missed,
      late,
      untouched: w ? w.untouched : null,
      leads: w ? w.leads : null,
      attention: m.state === "NOT_STARTED" || m.state === "LATE" || (pending ?? 0) > 0 || (missed ?? 0) > 0 || (late ?? 0) > 0
    };
  });
  const shown = filter === "all" ? rows : rows.filter((r) => FILTER_STATES[filter].includes(r.member.state));
  const order = new Map(members.map((m, i) => [m.id, i]));
  const keep = (a: BoardRow, b: BoardRow) => (order.get(a.member.id) ?? 0) - (order.get(b.member.id) ?? 0);
  if (sort === "name") return [...shown].sort((a, b) => a.member.name.localeCompare(b.member.name));
  if (sort === "attention") return [...shown].sort((a, b) => Number(b.attention) - Number(a.attention) || keep(a, b));
  return [...shown].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || keep(a, b));
}

export function filterCounts(members: TeamMember[]): Record<BoardFilter, number> {
  const c = (f: Exclude<BoardFilter, "all">) => members.filter((m) => FILTER_STATES[f].includes(m.state)).length;
  return { all: members.length, on_shift: c("on_shift"), late: c("late"), not_started: c("not_started"), on_leave: c("on_leave") };
}

export interface Kpi {
  key: "on_shift" | "calls" | "results" | "pending" | "missed" | "late";
  label: string;
  value: number | null;
  yesterday: number | null;
}
// Calls, results, pending and missed come only from get_admin_team_today (null without it: the tile is hidden, never a wrong 0).
export function kpis(members: TeamMember[], workload: Workload, numbers: TeamNumbers): Kpi[] {
  const ids = new Set(members.map((m) => m.id));
  const mine = numbers ? numbers.filter((n) => ids.has(n.employee_id)) : null;
  const sum = (f: (n: NonNullable<TeamNumbers>[number]) => number) => (mine ? mine.reduce((s, n) => s + f(n), 0) : null);
  const onShift = members.filter((m) => FILTER_STATES.on_shift.includes(m.state)).length;
  return [
    { key: "on_shift", label: "On shift", value: members.length ? onShift : null, yesterday: null },
    { key: "calls", label: "Calls today", value: sum((n) => n.calls[0]), yesterday: sum((n) => n.calls[1]) },
    { key: "results", label: "Results saved", value: sum((n) => n.results[0]), yesterday: sum((n) => n.results[1]) },
    { key: "pending", label: "Pending results", value: sum((n) => n.pending), yesterday: null },
    { key: "missed", label: "Missed reminders", value: sum((n) => n.missed ?? 0), yesterday: null },
    { key: "late", label: "Overdue leads", value: workload ? members.reduce((s, m) => s + (workload.get(m.id)?.overdue ?? 0), 0) : null, yesterday: null }
  ];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

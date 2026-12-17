// NI Review (2026-12-17, user-approved A1): an admin-only READ list of Not-interested leads that cannot move on by
// themselves. Data comes from the admin_ni_review_list RPC (supabase/sql/2026-12-17_admin_ni_review_list.sql), which
// returns no customer name or number. Nothing here writes: the admin opens the lead and uses the existing tools.

export type NiReviewGroup = "junk_refused" | "followup_timer" | "ni_followup" | "personal";

export const NI_REVIEW_GROUPS: NiReviewGroup[] = ["junk_refused", "followup_timer", "ni_followup", "personal"];

export const NI_REVIEW_GROUP_LABEL: Record<NiReviewGroup, string> = {
  junk_refused: "Stuck: junk refused",
  followup_timer: "Stuck: follow-up timer",
  ni_followup: "Not interested on Follow-up/Visit",
  personal: "Personal"
};

export interface NiReviewRow {
  lead_id: string;
  owner_id: string | null;
  owner_name: string | null;
  source: string | null;
  status: string | null;
  board_stage: string | null;
  recycle_count: number | null;
  ni_at: string | null;
  protected_until: string | null;
  group: NiReviewGroup;
}

export interface NiReviewOwner {
  id: string;
  name: string;
  count: number;
}

export interface NiReviewPage {
  total: number;
  groups: Partial<Record<NiReviewGroup, number>>;
  owners: NiReviewOwner[];
  rows: NiReviewRow[];
}

// Rows per RPC call; the CSV reads at most NI_REVIEW_CSV_MAX rows.
export const NI_REVIEW_PAGE_SIZE = 200;
export const NI_REVIEW_CSV_MAX = 1000;

const STAGE_LABEL: Record<string, string> = { LEADS: "Leads", FOLLOW_UP: "Follow-up", VISIT: "Visit", BOOKING: "Booking" };
const RESULT_LABEL: Record<string, string> = { NOT_INTERESTED: "Not interested" };

export const stageLabel = (stage: string | null | undefined) => (stage ? STAGE_LABEL[stage] || stage : "-");
export const resultLabel = (status: string | null | undefined) => (status ? RESULT_LABEL[status] || status : "-");

// Whole days since the Not-interested result was saved (null when unknown).
export function daysSince(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((nowMs - t) / 86_400_000));
}

// "17 Dec" in IST.
export function istDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

// What keeps the lead where it is, in plain English.
export function blockReason(row: NiReviewRow, nowMs: number): string {
  switch (row.group) {
    case "junk_refused":
      return `Auto-junk refused: had a positive result before (${row.recycle_count ?? 0} recycles)`;
    case "followup_timer": {
      const until = row.protected_until && Date.parse(row.protected_until) > nowMs ? ` until ${istDay(row.protected_until)}` : "";
      return `Restore protection${until} holds the follow-up recycle`;
    }
    case "ni_followup":
      return `${stageLabel(row.board_stage)} stage: follow-up timer runs, not the Not-interested cooldown`;
    case "personal":
      return "Personal lead: never recycled";
    default:
      return "-";
  }
}

export const NI_REVIEW_CSV_HEADER = ["lead_id", "owner", "source", "last_result", "stage", "days_since_result", "group", "blocked_by", "protected_until"];

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function niReviewCsv(rows: NiReviewRow[], nowMs: number): string {
  const lines = [NI_REVIEW_CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.lead_id,
        r.owner_name || "",
        r.source || "",
        resultLabel(r.status),
        stageLabel(r.board_stage),
        daysSince(r.ni_at, nowMs) ?? "",
        NI_REVIEW_GROUP_LABEL[r.group] || r.group,
        blockReason(r, nowMs),
        istDay(r.protected_until)
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// Defensive parse of the RPC answer (unknown groups are dropped, numbers default to 0).
export function parseNiReviewPage(data: unknown): NiReviewPage {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const groups: Partial<Record<NiReviewGroup, number>> = {};
  const g = (d.groups && typeof d.groups === "object" ? d.groups : {}) as Record<string, unknown>;
  for (const k of NI_REVIEW_GROUPS) if (typeof g[k] === "number") groups[k] = g[k] as number;
  const owners = Array.isArray(d.owners)
    ? (d.owners as Record<string, unknown>[])
        .filter((o) => o && typeof o.id === "string")
        .map((o) => ({ id: o.id as string, name: typeof o.name === "string" ? o.name : "-", count: typeof o.count === "number" ? o.count : 0 }))
    : [];
  const rows = Array.isArray(d.rows)
    ? (d.rows as NiReviewRow[]).filter((r) => r && typeof r.lead_id === "string" && NI_REVIEW_GROUPS.includes(r.group))
    : [];
  return { total: typeof d.total === "number" ? d.total : rows.length, groups, owners, rows };
}

// Performance report (2026-12-18): which active sales people are missing from the table for the chosen range.
// The report lists only people with a lead or a result in the range, so a new joiner can be absent without a word.
import { teamMembers, type TeamEmployee } from "./adminHome.ts";

// Names (A to Z) of the active sales people (lib/adminHome.ts teamMembers: employee / team leader, Sales or no
// department, test accounts out) that the report has no row for. Pass the UNFILTERED report of that range.
export function namesWithoutLeads(employees: TeamEmployee[], reportIds: (string | null | undefined)[]): string[] {
  const have = new Set(reportIds.filter(Boolean));
  return teamMembers(employees).filter((e) => !have.has(e.id)).map((e) => (e.name || "").trim() || e.id.slice(0, 8)).sort((a, b) => a.localeCompare(b));
}

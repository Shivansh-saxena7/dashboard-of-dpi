// Import fair order (2026-12-17, user's rule, v2): fresh LEAD rows of one CSV import are shared EQUALLY among the round-
// robin pool of that import: everyone gets floor(N/P); the N mod P left over go to whoever has had the FEWEST fresh
// CSV-import LEADs TODAY (IST day from 00:00; a month count was dropped because new or returning employees would get
// every remainder); ties -> the one whose last fresh lead is oldest (none in the last FAIR_LAST_LOOKBACK_DAYS IST days =
// oldest), then employee id. N < P -> only the N lowest today. Fresh leads no longer depend on the round-robin pointer.
// One read covers both: the pool's fresh rows of the last FAIR_LAST_LOOKBACK_DAYS IST days (today included).
//
// Pure (no I/O): shared by the import Edge Function (supabase/functions/_shared/distributeLeads.ts) and the known-answer
// checks in scripts/check-import-fair.js. Mode "off" (default) = the old round robin exactly; "shadow" = old round robin
// assigns, this only works out and logs what it would have done; "on" = this decides the ROUND_ROBIN leads.
// Project-rule leads, DATA leads, recycle sweep and the pointer logic in lib/calculateLeadAssignment.ts are untouched.

export type ImportFairMode = "off" | "shadow" | "on";

export const FAIR_LAST_LOOKBACK_DAYS = 7;

export interface FreshTally {
  // Fresh leads TODAY (IST).
  count: number;
  // Latest fresh assignment in the look-back window (ms), null = none (counts as oldest).
  lastAtMs: number | null;
}

// Settings column (if one is ever added) wins, then the Edge Function env var; anything else = off.
export function importFairMode(settingsValue: unknown, envValue: unknown): ImportFairMode {
  for (const v of [settingsValue, envValue]) {
    const s = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (s === "on" || s === "shadow" || s === "off") return s as ImportFairMode;
  }
  return "off";
}

// Start of the current IST day (00:00 IST), as epoch ms.
export function istDayStartMs(nowMs: number): number {
  const ist = new Date(nowMs + 330 * 60_000);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000;
}

// Where the one read starts: 00:00 IST, FAIR_LAST_LOOKBACK_DAYS - 1 days before today.
export function fairReadFromIso(nowMs: number): string {
  return new Date(istDayStartMs(nowMs) - (FAIR_LAST_LOOKBACK_DAYS - 1) * 86_400_000).toISOString();
}

// Fresh CSV-import LEAD rows of the look-back window -> per employee: today's count + latest time.
export function tallyFreshLeads(rows: { employee_id: string | null; assigned_at: string | null }[], nowMs: number): Map<string, FreshTally> {
  const today = istDayStartMs(nowMs);
  const out = new Map<string, FreshTally>();
  for (const r of rows || []) {
    if (!r || !r.employee_id) continue;
    const t = r.assigned_at ? Date.parse(r.assigned_at) : NaN;
    const cur = out.get(r.employee_id) || { count: 0, lastAtMs: null };
    if (Number.isFinite(t) && t >= today) cur.count += 1;
    if (Number.isFinite(t) && (cur.lastAtMs === null || t > cur.lastAtMs)) cur.lastAtMs = t;
    out.set(r.employee_id, cur);
  }
  return out;
}

// One pick: fewest in this import, then fewest today, then oldest last fresh lead, then employee id.
export function pickFairEmployee(candidateIds: string[], batchCounts: Map<string, number>, tallies: Map<string, FreshTally>): string | null {
  const ids = Array.from(new Set((candidateIds || []).filter((id) => typeof id === "string" && id)));
  if (ids.length === 0) return null;
  const key = (id: string) => {
    const t = tallies.get(id);
    return { b: batchCounts.get(id) || 0, m: t ? t.count : 0, last: t && t.lastAtMs !== null ? t.lastAtMs : -Infinity };
  };
  ids.sort((x, y) => {
    const a = key(x);
    const b = key(y);
    if (a.b !== b.b) return a.b - b.b;
    if (a.m !== b.m) return a.m - b.m;
    if (a.last !== b.last) return a.last - b.last;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return ids[0];
}

// Whole-import plan for a single shared pool (used by the checks and the read-only simulation).
export function planFairImport(n: number, poolIds: string[], tallies: Map<string, FreshTally>): string[] {
  const batch = new Map<string, number>();
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = pickFairEmployee(poolIds, batch, tallies);
    if (!id) break;
    out.push(id);
    batch.set(id, (batch.get(id) || 0) + 1);
  }
  return out;
}

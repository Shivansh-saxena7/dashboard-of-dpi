// Data list (2026-12-18, egress): a realtime event used to reload all of an employee's Data leads (about 465 rows,
// 1,400 times a day for the team). Now only the leads the events name are read again and put into the list. Pure,
// known-answer tested in scripts/check-list-patch.js.

export const LIST_PATCH_DELAY_MS = 300; // one save fires several events: read once per burst
export const LIST_PATCH_MAX_IDS = 40; // more than this in one burst (an import, a bulk reassign): reload the whole list
// Egress (2026-12-26): 15 -> 120 minutes. Page open and reconnect still read the whole list; realtime patches unchanged.
export const LIST_FULL_RELOAD_MS = 120 * 60 * 1000; // an event this long after the last full read reloads everything

// The lead a realtime event is about; null = not known (a delete, a shortened event): reload the whole list.
export function changedLeadId(table: "leads" | "lead_history", payload: { new?: unknown } | null | undefined): string | null {
  const row = (payload?.new || {}) as { id?: unknown; lead_id?: unknown };
  const id = table === "leads" ? row.id : row.lead_id;
  return typeof id === "string" && id ? id : null;
}

type Row = { id: string; created_at?: string | null };

// Puts the rows just read into the list. A lead that was asked for and did not come back is no longer this
// employee's Data: it leaves the list. New leads go where the full read (newest created first) would put them; the
// others stay exactly where they are.
export function patchList<T extends Row>(list: T[], askedIds: readonly string[], rows: readonly T[]): T[] {
  const fresh = new Map(rows.map((r) => [r.id, r]));
  const asked = new Set(askedIds);
  const next = list.filter((l) => !asked.has(l.id) || fresh.has(l.id)).map((l) => fresh.get(l.id) ?? l);
  const known = new Set(list.map((l) => l.id));
  const at = (r: Row) => (r.created_at ? Date.parse(r.created_at) : 0);
  for (const row of rows) {
    if (known.has(row.id)) continue;
    known.add(row.id);
    const i = next.findIndex((l) => at(l) < at(row));
    if (i < 0) next.push(row);
    else next.splice(i, 0, row);
  }
  return next;
}

// Egress A′ (2026-12-28): the Data list read asks for one-letter column names and turns them back into the usual
// row shape right away, so every screen, filter, count and queue sees exactly the same rows as before. One spec
// gives both the select string and the mapping, so the two can never drift apart. ~24% fewer bytes (measured).
export type KeySpec = readonly (readonly [string, string])[]; // [short name, column]
export const DATA_LEAD_KEYS: KeySpec = [["i", "id"], ["n", "name"], ["m", "mobile"], ["o", "source"], ["s", "status"], ["b", "board_stage"], ["c", "created_at"]];
export const DATA_HISTORY_KEYS: KeySpec = [["i", "id"], ["k", "call_count"], ["a", "assigned_at"], ["f", "first_call_at"], ["w", "first_whatsapp_at"], ["u", "outcome_at"], ["l", "last_activity_at"], ["x", "last_call_click_at"]];

export function shortSelect(lead: KeySpec, history: KeySpec): string {
  const list = (spec: KeySpec) => spec.map(([short, column]) => `${short}:${column}`).join(", ");
  return `${list(lead)}, lead_history!inner(${list(history)})`;
}

function expandOne(row: Record<string, unknown>, spec: KeySpec): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [short, column] of spec) out[column] = row[short];
  return out;
}

// Short rows back to { id, name, ..., lead_history: [{ id, call_count, ... }] }.
export function expandRows<T>(rows: unknown, lead: KeySpec, history: KeySpec): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row: Record<string, unknown>) => {
    const out = expandOne(row, lead);
    const embedded = row.lead_history;
    out.lead_history = Array.isArray(embedded) ? embedded.map((h: Record<string, unknown>) => expandOne(h, history)) : [];
    return out as T;
  });
}

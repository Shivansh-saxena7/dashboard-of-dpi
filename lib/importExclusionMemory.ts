// Import exclusion memory (2026-12-17, user-approved option 2): the CSV import page remembers, in THIS browser only,
// which employees the admin excluded from the round-robin pool on their last LEAD import (AUTO mode), and pre-ticks
// them next time with an "Excluded last time" note. The admin can untick anyone for a single import.
// Browser-only (localStorage): no DB column, no Edge Function change. Kept per login (auth user id), so another admin
// on the same browser starts clean. Any storage problem (blocked, full, bad JSON) = nothing remembered, never a crash.

export const IMPORT_EXCLUSION_KEY = "dpi.importExcluded.v1";

interface Saved {
  uid: string;
  ids: string[];
  at: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

// Last excluded ids for this login; [] when none, another login, or storage is unusable.
export function readLastExcluded(uid: string | null | undefined, store: StorageLike | null = storage()): string[] {
  if (!uid || !store) return [];
  try {
    const raw = store.getItem(IMPORT_EXCLUSION_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw) as Partial<Saved>;
    if (!saved || saved.uid !== uid || !Array.isArray(saved.ids)) return [];
    return Array.from(new Set(saved.ids.filter((id): id is string => typeof id === "string" && id.length > 0)));
  } catch {
    return [];
  }
}

// Remember the list used by a successful import (an empty list is remembered too: nothing pre-ticked next time).
export function saveLastExcluded(uid: string | null | undefined, ids: string[], store: StorageLike | null = storage(), nowMs: number = Date.now()): boolean {
  if (!uid || !store) return false;
  try {
    const clean = Array.from(new Set((ids || []).filter((id) => typeof id === "string" && id.length > 0)));
    store.setItem(IMPORT_EXCLUSION_KEY, JSON.stringify({ uid, ids: clean, at: nowMs } satisfies Saved));
    return true;
  } catch {
    return false;
  }
}

// Only ids of employees the page currently knows (someone who left drops out quietly).
export function knownExcluded(ids: string[], known: Map<string, string>): string[] {
  return ids.filter((id) => known.has(id));
}

// Notes of one assignment, kept for a minute (2026-12-07, egress): reopening the same lead's sheet within 60 s shows
// the notes without asking the database again. Never stale on purpose: a save in the sheet reloads (force), and any
// realtime change on the employee's leads/assignments (LeadList / DataList) clears the whole cache.
export const NOTES_CACHE_MS = 60 * 1000;

type Entry = { at: number; data: unknown[] };
const cache = new Map<string, Entry>();

export function getCachedNotes<T>(leadHistoryId: string, now: number = Date.now()): T[] | null {
  const e = cache.get(leadHistoryId);
  if (!e) return null;
  if (now - e.at >= NOTES_CACHE_MS) {
    cache.delete(leadHistoryId);
    return null;
  }
  return e.data as T[];
}

export function setCachedNotes(leadHistoryId: string, data: unknown[], now: number = Date.now()): void {
  cache.set(leadHistoryId, { at: now, data });
}

export function clearNotesCache(): void {
  cache.clear();
}

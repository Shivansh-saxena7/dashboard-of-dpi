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

// Egress (2026-12-26): after a short realtime disconnect the whole list is not read again. A light read (ids and a few
// fields, columns aliased short) is compared with the list on screen; only the leads that differ are read again
// (patchList). A disconnect of RECONNECT_FULL_AFTER_MS or more, or anything unclear, reads the whole list as before.
export const RECONNECT_FULL_AFTER_MS = 15 * 60 * 1000;
export const STAMP_PAGE_ROWS = 1000; // PostgREST returns 1000 rows at most: a full page means "maybe more"
export const STAMP_MAX_PAGES = 3; // Egress B (2026-12-28): lists up to 2,999 leads get the light read in pages; bigger = whole list
export const STAMP_READ_MAX = STAMP_PAGE_ROWS * STAMP_MAX_PAGES;
// Reads the light rows page by page (ordered by id). null = an error, or still more after the last page: read the whole
// list. A row that moved between pages shows up twice (leadsToReadAfterReconnect then reads the whole list) or is
// missing (it is then read again by the patch), so a page shift never leaves a wrong card.
export async function readStampPages(
  readPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>
): Promise<Stamp[] | null> {
  const all: Stamp[] = [];
  for (let page = 0; page < STAMP_MAX_PAGES; page++) {
    const { data, error } = await readPage(page * STAMP_PAGE_ROWS, (page + 1) * STAMP_PAGE_ROWS - 1);
    if (error || !Array.isArray(data)) return null;
    all.push(...(data as Stamp[]));
    if (data.length < STAMP_PAGE_ROWS) return all;
  }
  return null;
}

// A moment on the phone's two clocks: the steady one (performance.now, not moved by clock changes) and the wall clock.
export type ClockMark = { perf: number; wall: number };
export function clockMark(): ClockMark {
  return { perf: typeof performance !== "undefined" ? performance.now() : 0, wall: Date.now() };
}

// How long the list was not listening, measured on the phone only. The larger of the two clocks is used (the steady
// clock may stand still while the phone sleeps; the wall clock may be wrong). Unknown, negative or not a number on
// either clock = null: read the whole list.
export function reconnectGapMs(since: ClockMark | null, now: ClockMark): number | null {
  if (!since) return null;
  const perf = now.perf - since.perf, wall = now.wall - since.wall;
  if (!Number.isFinite(perf) || !Number.isFinite(wall) || perf < 0 || wall < 0) return null;
  return Math.max(perf, wall);
}
export function reconnectNeedsFullRead(since: ClockMark | null, now: ClockMark): boolean {
  const gap = reconnectGapMs(since, now);
  return gap === null || gap >= RECONNECT_FULL_AFTER_MS;
}

// Light read row: i = lead id, s = status, b = board stage, lead_history[0]: a = last_activity_at, c = call_count,
// p = paused_until, v = pause_verified_at (p / v only where the list itself shows them), h = assignment id (a lead
// given away and back gets a new assignment, so it is read again).
export type Stamp = { i?: unknown; s?: unknown; b?: unknown; lead_history?: { a?: unknown; c?: unknown; p?: unknown; v?: unknown; h?: unknown }[] | null };
type StampRow = { id: string; status?: unknown; board_stage?: unknown; lead_history?: Record<string, unknown>[] | null };
const STAMP_FIELDS: [keyof Stamp & string, string][] = [["s", "status"], ["b", "board_stage"]];
const STAMP_HISTORY_FIELDS: [string, string][] = [["a", "last_activity_at"], ["c", "call_count"], ["p", "paused_until"], ["v", "pause_verified_at"], ["h", "id"]];

// The leads to read again after a short disconnect: new ones, ones that left the list (owner changed, recycled, junk:
// the patch read does not return them, so patchList drops them) and ones whose fields differ. null = read the whole list
// (no answer, a capped answer, a row without an id, the same id twice, or more than LIST_PATCH_MAX_IDS leads).
export function leadsToReadAfterReconnect(list: readonly StampRow[], stamps: readonly Stamp[] | null | undefined): string[] | null {
  if (!Array.isArray(stamps) || stamps.length >= STAMP_READ_MAX) return null;
  const onScreen = new Map(list.map((l) => [l.id, l]));
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const st of stamps) {
    const id = st?.i;
    if (typeof id !== "string" || !id || seen.has(id)) return null;
    seen.add(id);
    const row = onScreen.get(id);
    if (!row) { ids.push(id); continue; }
    const h = (row.lead_history || [])[0] || {};
    const sh = (st.lead_history || [])[0] || {};
    const differs =
      STAMP_FIELDS.some(([k, f]) => (row as Record<string, unknown>)[f] !== undefined && (row as Record<string, unknown>)[f] !== (st as Record<string, unknown>)[k]) ||
      STAMP_HISTORY_FIELDS.some(([k, f]) => h[f] !== undefined && (h[f] ?? null) !== ((sh as Record<string, unknown>)[k] ?? null));
    if (differs) ids.push(id);
  }
  for (const id of onScreen.keys()) if (!seen.has(id)) ids.push(id);
  return ids.length > LIST_PATCH_MAX_IDS ? null : ids;
}

// The earlier of two marks (the longer break), or the one that is known.
export function earliestMark(a: ClockMark | null, b: ClockMark | null): ClockMark | null {
  if (!a) return b;
  if (!b) return a;
  return a.perf <= b.perf ? a : b;
}

// When the page went into the background (a phone screen off, another app). Kept for 2 minutes after it is back, the
// time a realtime reconnect takes; then forgotten, so an old break is never counted for a later reconnect.
export const HIDDEN_MARK_KEEP_MS = 2 * 60 * 1000;
export function trackHiddenSince(ref: { current: ClockMark | null }): () => void {
  if (typeof document === "undefined") return () => {};
  let forget: ReturnType<typeof setTimeout> | null = null;
  const onChange = () => {
    if (forget) { clearTimeout(forget); forget = null; }
    if (document.visibilityState === "hidden") {
      if (!ref.current) ref.current = clockMark();
    } else {
      forget = setTimeout(() => { ref.current = null; forget = null; }, HIDDEN_MARK_KEEP_MS);
    }
  };
  document.addEventListener("visibilitychange", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
    if (forget) clearTimeout(forget);
  };
}

// Egress Cut 4 (2026-12-27): the list kept for coming back to the page (Home <-> Leads <-> Data). JS memory only, never
// localStorage / IndexedDB: a reload, closing the tab or a logout drops it. Taken once; used only when the page was
// away less than RECONNECT_FULL_AFTER_MS, the last whole read is under LIST_FULL_RELOAD_MS old, and at leaving the
// list was in step (realtime listening, no event waiting, no read running). The caller then runs the light stamp
// read, which re-reads only what changed; anything unclear there reads the whole list.
export type KeptList<T> = { rows: T[]; syncedAt: ClockMark; fullAt: number };
const keptLists = new Map<string, KeptList<unknown>>();
export function keepList<T>(key: string, rows: T[], syncedAt: ClockMark | null, fullAt: number): void {
  keptLists.delete(key);
  if (!syncedAt || !(fullAt > 0) || !Array.isArray(rows)) return;
  keptLists.set(key, { rows, syncedAt, fullAt });
}
export function takeKeptList<T>(key: string, now: ClockMark, nowMs: number = Date.now()): KeptList<T> | null {
  const kept = keptLists.get(key);
  keptLists.delete(key);
  if (!kept || reconnectNeedsFullRead(kept.syncedAt, now)) return null;
  const age = nowMs - kept.fullAt;
  if (!(age >= 0 && age < LIST_FULL_RELOAD_MS)) return null;
  return kept as KeptList<T>;
}
export function clearKeptLists(): void {
  keptLists.clear();
}
// When the kept list was last surely in step; null = do not keep it.
export function syncedAtOnLeave(
  o: { joined: boolean; loaded: boolean; pending: boolean; readsRunning: number; lostAt: ClockMark | null; hiddenAt: ClockMark | null },
  now: ClockMark
): ClockMark | null {
  if (!o.joined || !o.loaded || o.pending || o.readsRunning > 0) return null;
  return earliestMark(o.lostAt, o.hiddenAt) ?? now;
}

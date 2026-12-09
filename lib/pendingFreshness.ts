// WhatsApp counts freshness (2026-12-09). Pure (no React, no database), so the build guard runs the very same code.
//   * A WhatsApp tap re-reads the counts only when the last read is older than PENDING_MAX_AGE_MS (60 s): a message is
//     never built from counts that are hours old, and taps in a row cost one read, not one each.
//   * The message's blocks, the 30-minute result grace and its "as of" time all use the time the counts are true for
//     (the read's generated_at), never the moment the message is built: an old read can never show a new "as of".
import { pendingGroups, type PendingMember } from "./pendingGroups.ts";
import { combinedMessage } from "./whatsappNotify.ts";

export const PENDING_MAX_AGE_MS = 60_000;

// The time the counts are true for: the function's generated_at (server clock), else the moment the read came back.
export function dataTime(data: unknown, fetchedAt: number): number {
  const t = Date.parse(String((data as { generated_at?: unknown } | null)?.generated_at ?? ""));
  return Number.isFinite(t) ? t : fetchedAt;
}

// Fresh enough to reuse: read within maxAge (client clock).
export function isFresh(fetchedAt: number | null, now: number, maxAge: number = PENDING_MAX_AGE_MS): boolean {
  return fetchedAt !== null && now - fetchedAt >= 0 && now - fetchedAt < maxAge;
}

// One employee's message from one read of the counts, as of that read's time.
export function messageFromSnapshot(m: PendingMember | undefined, calendar: Parameters<typeof pendingGroups>[1], generatedAt: number): string {
  return m && !m.on_leave ? combinedMessage(m.name ?? "", pendingGroups(m, calendar, generatedAt), generatedAt) : "";
}

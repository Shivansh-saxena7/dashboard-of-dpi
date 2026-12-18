// The lead_engine_settings row for the display switches (card, "given by admin", "previously with"), read once and
// shared (2026-12-18, egress): every list page used to ask for the same row three times, again on every visit.
// Remembered in this tab's memory for 5 minutes; callers that ask at the same moment share one request. A failed or
// empty answer is never remembered. Not for anything that decides what may be saved: the database checks that itself.
import { supabase } from "@/lib/supabase";

export const ENGINE_SETTINGS_REMEMBER_MS = 5 * 60 * 1000;

type Row = Record<string, unknown>;
export type EngineSettingsAnswer = { data: Row | null; error: { message: string } | null };

let saved: { row: Row; at: number } | null = null;
let pending: Promise<EngineSettingsAnswer> | null = null;

export function readEngineSettings(): Promise<EngineSettingsAnswer> {
  if (saved && Date.now() - saved.at < ENGINE_SETTINGS_REMEMBER_MS) return Promise.resolve({ data: saved.row, error: null });
  if (!pending) {
    pending = (async (): Promise<EngineSettingsAnswer> => {
      try {
        const { data, error } = await supabase.from("lead_engine_settings").select("*").eq("id", 1).maybeSingle();
        if (!error && data) saved = { row: data as Row, at: Date.now() };
        return { data: (data ?? null) as Row | null, error };
      } catch (err) {
        return { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
      } finally {
        pending = null;
      }
    })();
  }
  return pending;
}

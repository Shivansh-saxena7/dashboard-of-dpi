"use client";
// Admin Home v3 team numbers (2026-11-29): one call to get_admin_team_today (admin only, counts only), made AFTER the
// Home has painted, given up after 8 s. Missing function (not applied yet), refused, slow or failed: the board simply
// shows shift + workload with "—" for these numbers. No polling: it reloads with the Home's Refresh only.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export const TEAM_TODAY_TIMEOUT_MS = 8000;

export interface AdminTeamToday {
  me: string | null;
  members: { employee_id: string; calls: [number, number]; results: [number, number]; pending: number; missed?: number }[];
  engine: { added: [number, number]; assigned: [number, number]; unowned: number };
  to_verify: { visits: number; bookings: number };
}

export function useAdminTeamToday(ready: boolean) {
  const [data, setData] = useState<AdminTeamToday | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ok" | "off">("idle");
  const load = useCallback(async () => {
    setState("loading");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TEAM_TODAY_TIMEOUT_MS);
    try {
      const { data: d, error } = await supabase.rpc("get_admin_team_today").abortSignal(ctrl.signal);
      if (error || !d) {
        setState("off");
        return;
      }
      setData(d as AdminTeamToday);
      setState("ok");
    } catch {
      setState("off");
    } finally {
      clearTimeout(timer);
    }
  }, []);
  useEffect(() => {
    if (ready && state === "idle") void load();
  }, [ready, state, load]);
  return { data, state, reload: load };
}

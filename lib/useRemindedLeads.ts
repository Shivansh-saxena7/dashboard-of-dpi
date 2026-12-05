"use client";
// The employee's own leads whose latest reminder is already past (2026-12-03), for ?filter=reminder-overdue /
// ?filter=no-activity. One bounded read of the employee's own reminder notes (RLS: own rows only), only while one of
// those filters is open. Same rule as get_admin_employee_pending "reminded".
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export const REMINDED_LIMIT = 5000;

export function useRemindedLeads(employeeId: string | null | undefined, enabled: boolean): { reminded: Set<string>; loaded: boolean } {
  const [state, setState] = useState<{ reminded: Set<string>; loaded: boolean }>({ reminded: new Set(), loaded: false });
  useEffect(() => {
    if (!enabled || !employeeId) return;
    let alive = true;
    (async () => {
      const { data, error } = await supabase
        .from("lead_notes")
        .select("lead_id, reminder_at")
        .eq("employee_id", employeeId)
        .not("reminder_at", "is", null)
        .order("reminder_at", { ascending: false })
        .limit(REMINDED_LIMIT);
      if (!alive) return;
      if (error) {
        setState({ reminded: new Set(), loaded: true });
        return;
      }
      const latest = new Map<string, number>();
      for (const r of (data || []) as { lead_id: string; reminder_at: string }[]) if (!latest.has(r.lead_id)) latest.set(r.lead_id, Date.parse(r.reminder_at));
      const now = Date.now();
      setState({ reminded: new Set([...latest].filter(([, at]) => Number.isFinite(at) && at < now).map(([id]) => id)), loaded: true });
    })();
    return () => {
      alive = false;
    };
  }, [employeeId, enabled]);
  return state;
}

"use client";
// Live pending work per employee for the Admin WhatsApp message (2026-12-03 v3): one admin-only, read-only call
// (get_admin_employee_pending) when the notifications page opens, plus "Try again". Never polled. If the function is
// missing, refuses, is slow (8 s) or is an older version (without the v3 lists), state is "off": the WhatsApp buttons
// are disabled and no message is built from old notifications. The counting itself is lib/pendingGroups.ts (pure,
// the Employee Home helpers, one block per lead).
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useWorkingCalendar } from "@/lib/useWorkingCalendar";
import { isPendingMemberV3, type PendingMember } from "@/lib/pendingGroups";

export const PENDING_TIMEOUT_MS = 8000;
export type PendingState = "loading" | "ok" | "off";
export type { PendingMember } from "@/lib/pendingGroups";

export function useEmployeePending() {
  const calendar = useWorkingCalendar();
  const [members, setMembers] = useState<PendingMember[]>([]);
  const [state, setState] = useState<PendingState>("loading");
  const load = useCallback(async () => {
    setState("loading");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PENDING_TIMEOUT_MS);
    try {
      const { data, error } = await supabase.rpc("get_admin_employee_pending").abortSignal(ctrl.signal);
      const list = (data as { members?: unknown[] } | null)?.members;
      if (error || !Array.isArray(list) || !list.every(isPendingMemberV3)) {
        setState("off");
        return;
      }
      setMembers(list as PendingMember[]);
      setState("ok");
    } catch {
      setState("off");
    } finally {
      clearTimeout(timer);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { members, state, calendar, reload: load };
}

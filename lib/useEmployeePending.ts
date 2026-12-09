"use client";
// Live pending work per employee for the Admin WhatsApp message (2026-12-03 v3): one admin-only, read-only call
// (get_admin_employee_pending) when the notifications page opens, plus "Try again". Never polled. If the function is
// missing, refuses, is slow (8 s) or is an older version (without the v3 lists), state is "off": the WhatsApp buttons
// are disabled and no message is built from old notifications. The counting itself is lib/pendingGroups.ts (pure,
// the Employee Home helpers, one block per lead).
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useWorkingCalendar } from "@/lib/useWorkingCalendar";
import { isPendingMemberV3, type PendingMember } from "@/lib/pendingGroups";
import { dataTime, isFresh } from "@/lib/pendingFreshness";
export { PENDING_MAX_AGE_MS } from "@/lib/pendingFreshness";

export const PENDING_TIMEOUT_MS = 8000;
export const PENDING_RETRY_DELAY_MS = 1500;
// Retry only a slow or dropped call: statement timeout, abort, network; never 42501 (refused) or a missing function.
export function isRetryable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "57014") return true;
  if (error.code === "42501" || error.code === "PGRST202" || error.code === "42883") return false;
  return !error.code || /abort|fetch|network|load failed/i.test(error.message ?? "");
}
export type PendingState = "loading" | "ok" | "off";
export type PendingSnapshot = { members: PendingMember[]; generatedAt: number };
export type { PendingMember } from "@/lib/pendingGroups";

export function useEmployeePending() {
  const calendar = useWorkingCalendar();
  const [members, setMembers] = useState<PendingMember[]>([]);
  const [state, setState] = useState<PendingState>("loading");
  const [generatedAt, setGeneratedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const snap = useRef<{ members: PendingMember[]; generatedAt: number; fetchedAt: number } | null>(null);
  const load = useCallback(async (quiet = false): Promise<PendingSnapshot | null> => {
    if (quiet) setRefreshing(true);
    else setState("loading");
    // A slow moment (statement timeout 57014, network blip, our 8 s abort) gets ONE quiet retry before "off";
    // a refusal (not an admin) or an older function version does not.
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), PENDING_TIMEOUT_MS);
      let retryable = true;
      try {
        const { data, error } = await supabase.rpc("get_admin_employee_pending").abortSignal(ctrl.signal);
        const list = (data as { members?: unknown[] } | null)?.members;
        if (!error && Array.isArray(list) && list.every(isPendingMemberV3)) {
          const fetchedAt = Date.now();
          const next = { members: list as PendingMember[], generatedAt: dataTime(data, fetchedAt), fetchedAt };
          snap.current = next;
          setMembers(next.members);
          setGeneratedAt(next.generatedAt);
          setState("ok");
          setRefreshing(false);
          return { members: next.members, generatedAt: next.generatedAt };
        }
        retryable = Boolean(error) && isRetryable(error);
      } catch {
        retryable = true;
      } finally {
        clearTimeout(timer);
      }
      if (!retryable || attempt === 1) break;
      await new Promise((r) => setTimeout(r, PENDING_RETRY_DELAY_MS));
    }
    snap.current = null;
    setState("off");
    setRefreshing(false);
    return null;
  }, []);
  // For a WhatsApp tap: the counts as of at most PENDING_MAX_AGE_MS ago, re-read (quietly) only when older.
  const ensureFresh = useCallback(async (): Promise<PendingSnapshot | null> => {
    const s = snap.current;
    if (s && isFresh(s.fetchedAt, Date.now())) return { members: s.members, generatedAt: s.generatedAt };
    return load(true);
  }, [load]);
  useEffect(() => {
    void load();
  }, [load]);
  return { members, state, calendar, generatedAt, refreshing, ensureFresh, reload: () => load() };
}

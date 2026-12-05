"use client";
// Live pending work per employee for the Admin WhatsApp message (2026-12-03): one admin-only, read-only call
// (get_admin_employee_pending) when the notifications page opens, plus Refresh. Never polled. If the function is
// missing, refuses or is slow (8 s), state is "off": the WhatsApp buttons are disabled and no message is built from
// old notifications. "Calls need a result", "late follow-ups" and "recycle tomorrow" use the same app helpers as the
// Employee Home (isQueueable + isPendingResult, isFollowUpOverdue, recyclingTomorrowCutoffFor with the working calendar)
// on the lead fields the function returns. "Not called again" is the Work Report's stuck-leads rule, counted in SQL.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useWorkingCalendar } from "@/lib/useWorkingCalendar";
import { isFollowUpOverdue, isPendingResult, isQueueable, recyclingTomorrowCutoffFor, type HomeLead } from "@/lib/employeeHome";
import type { WaKind } from "@/lib/whatsappNotify";

export const PENDING_TIMEOUT_MS = 8000;
export type PendingState = "loading" | "ok" | "off";
type Pair = [number, string | null];
type SlaRow = [string, string | null, string | null, string | null, number | null, boolean | null, string | null, string | null, string | null, string | null, string | null, number | null, string | null];
export interface PendingMember {
  employee_id: string;
  name: string | null;
  not_called_again: Pair;
  new_leads: Pair;
  new_data: Pair;
  due: string[];
  missed: string[];
  snooze: Pair;
  visits: Pair;
  sla: SlaRow[];
}
export type PendingGroup = { kind: WaKind; count: number; leadId: string | null };

function slaLead(r: SlaRow): HomeLead {
  const [id, status, board_stage, sla_deadline, recycle_count, is_personal_lead, paused_until, last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at] = r;
  return { id, status, board_stage, sla_deadline, recycle_count, is_personal_lead, lead_history: [{ paused_until, last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at }] } as unknown as HomeLead;
}
const one = (ids: string[]) => (ids.length === 1 ? ids[0] : null);

// One employee's live pending work as message groups (count > 0 only), the Employee Home way:
// calls need a result = isQueueable + isPendingResult (the Home's "pending-result" filter; no age limit);
// late = missed reminders + overdue follow-ups (each lead once); due = today's reminders that are not late.
export function pendingGroups(m: PendingMember, calendar: Parameters<typeof isFollowUpOverdue>[1], now: number = Date.now()): PendingGroup[] {
  const leads = m.sla.map(slaLead);
  const late = new Set(m.missed);
  for (const l of leads) if (isFollowUpOverdue(l, calendar)) late.add(l.id);
  const lateIds = Array.from(late);
  const dueIds = m.due.filter((id) => !late.has(id));
  const recycleIds = leads.filter((l) => recyclingTomorrowCutoffFor(l, calendar, now) !== null).map((l) => l.id);
  const pendingIds = leads.filter((l) => isQueueable(l, now) && isPendingResult(l)).map((l) => l.id);
  const groups: PendingGroup[] = [
    { kind: "no_result", count: pendingIds.length, leadId: one(pendingIds) },
    { kind: "followups_late", count: lateIds.length, leadId: one(lateIds) },
    { kind: "not_called_again", count: m.not_called_again[0], leadId: m.not_called_again[1] },
    { kind: "recycle_tomorrow", count: recycleIds.length, leadId: one(recycleIds) },
    { kind: "followups_due", count: dueIds.length, leadId: one(dueIds) },
    { kind: "snooze_today", count: m.snooze[0], leadId: m.snooze[1] },
    { kind: "visits_today", count: m.visits[0], leadId: m.visits[1] },
    { kind: "assigned", count: m.new_leads[0], leadId: m.new_leads[1] },
    { kind: "assigned_data", count: m.new_data[0], leadId: m.new_data[1] }
  ];
  return groups.filter((g) => g.count > 0);
}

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
      const list = (data as { members?: PendingMember[] } | null)?.members;
      if (error || !Array.isArray(list)) {
        setState("off");
        return;
      }
      setMembers(list);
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

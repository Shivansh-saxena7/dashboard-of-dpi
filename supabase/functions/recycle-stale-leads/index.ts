// @ts-nocheck

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createMonitoredClient, withMonitoring } from "../_shared/monitoring.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.0";
import { calculateSLAStatus, FOLLOWUP_INACTIVITY_WARNING_DAYS } from "../../../lib/calculateSLAStatus.ts";
import { calculateLeadAssignment } from "../../../lib/calculateLeadAssignment.ts";
import { isLeadTerminal } from "../../../lib/isLeadTerminal.ts";
import { fetchAllRows } from "../../../lib/fetchAllRows.ts";
import { logAnomaly } from "../../../lib/logAnomaly.ts";
import { istDateYmd, ownerLeaveEvents, ownerLeaveSkipReason, ownersOnLeave, canReceiveRecycle } from "../../../lib/ownerLeave.ts";
import { prevOwnerFallbackSeverity, siblingGuardSummarySeverity } from "../../../lib/sweepAnomalySeverity.ts";
import { leaveAdjustedSlaDeadline, ownerCalendar, employeesInReturnGrace } from "../../../lib/ownerLeaveCalendar.ts";
import { isNotificationWindowOpen, loadJobWorkingCalendar, nonWorkingStatusAt, timerCalendar, timerMsUntil } from "../../../lib/workingCalendar.ts";
import { isWithinRecycleHours } from "../../../lib/recycleHours.ts";
import { buildPreviousOwnerEndTimes } from "../../../lib/pickRecycleOwner.ts";
import { pickRecycleOwnerCapped, recordRecycleGiven, RECYCLE_PER_OWNER_CAP_PER_SWEEP } from "../../../lib/recyclePerOwnerCap.ts";
import { autoJunkDecision, autoRecycleEnabled, DEFAULT_MAX_AUTO_JUNK_PER_SWEEP, junkAttemptResult } from "../../../lib/autoJunkGuard.ts";
import { buildHolderIndex, decideSiblingGuard, guardMode, type PositiveHolder } from "../../../lib/recycleSiblingGuard.ts";
import { reminderHoldMaxDays, reminderHoldMode } from "../../../lib/reminderHold.ts";
import { restoreHoldApplies, restoreHoldMode } from "../../../lib/restoreHold.ts";
import { OWNER_PICK_STATUSES, compareSweepReads, readNotInterestedRows, readPreviousOwners, recycleReadsMode } from "../../../lib/recycleSweepReads.ts";
import { compareCandidates, readSweepCandidates } from "../../../lib/recycleSweepCandidates.ts";

// Minutes after sla_office_end_time that recycled leads may still be
// handed out (Option A Phase 1, 2026-10-08). 0 = none.
const RECYCLE_ELIGIBILITY_GRACE_MINUTES = 0;

// Backlog-recycle cap (2026-10-03). Follow-up-inactivity / Data-max-
// attempts recycles were silently failing on every sweep since
// 2026-08-06 (lead_history_ended_reason_check didn't allow those
// reasons), building a ~1,281-lead backlog. Once that constraint is
// fixed, recycling the whole backlog in one sweep would dump 100+ old
// leads on each shift-active employee at once — so at most this many
// of THESE recycle attempts happen per sweep (oldest last_activity_at
// first, see the sort below), round-robin spreading them as usual.
// Flat total, not per-employee. Fresh-lead recycles (SLA_BREACHED /
// RECYCLE_READY) are deliberately NOT capped — new leads never wait
// behind the backlog. Counts attempts, not successes, so a failing
// RPC can't turn into an uncapped retry storm.
const BACKLOG_RECYCLE_CAP_PER_SWEEP = 10;
const CAPPED_RECYCLE_STATUSES = new Set(["FOLLOWUP_INACTIVITY_RECYCLE_READY", "DATA_MAX_ATTEMPTS_REACHED"]);

// SLA_BREACHED cap (2026-10-08). A batch assigned together shares one SLA
// deadline, so it breaches together: on 08 Oct 12:30 one sweep moved 143
// untouched NEW leads at once (153 more share 09 Oct 12:30). At most this
// many SLA_BREACHED recycles per sweep, OLDEST DEADLINE FIRST (see
// orderSlaCandidatesByDeadline); the rest stay SLA_BREACHED and go in the
// next sweeps — nothing is dropped, nothing else is written for them.
// Separate counter from the backlog cap above; RECYCLE_READY stays
// uncapped. Counts attempts, same reason as the backlog cap.
const SLA_BREACHED_RECYCLE_CAP_PER_SWEEP = 30;

// Puts the leads that can only take the SLA path (LEAD, NEW, Leads stage,
// no activity since assignment) in sla_deadline order, oldest first —
// WITHOUT moving any other lead: they are re-sorted only among their own
// positions, so every other path sees exactly the same visit order as
// before.
function orderSlaCandidatesByDeadline(order) {
  const isSlaCandidate = (lead) => {
    const h = lead.lead_history[0];
    return lead.lead_type !== "DATA" && lead.status === "NEW" && Boolean(lead.sla_deadline) &&
      (!lead.board_stage || lead.board_stage === "LEADS") &&
      !(h?.last_activity_at && h?.assigned_at && new Date(h.last_activity_at).getTime() > new Date(h.assigned_at).getTime());
  };
  const slots = [];
  order.forEach((lead, index) => { if (isSlaCandidate(lead)) slots.push(index); });
  const byDeadline = slots.map((i) => order[i]).sort((a, b) => new Date(a.sla_deadline).getTime() - new Date(b.sla_deadline).getTime());
  const result = [...order];
  slots.forEach((slot, k) => { result[slot] = byDeadline[k]; });
  return result;
}

// Scheduled sweep (pg_cron, every 15 min — modeled on
// mark-missed-posts). No CORS, no caller-identity resolution: this
// is a system job, never invoked from the browser, same posture as
// mark-missed-posts itself.
//
// For each non-terminal lead (has an active lead_history row):
//   - JUNK_ELIGIBLE (max recycles OR repeat NOT_INTERESTED — either
//     trigger, regardless of Project Rule status) -> mark_lead_junk_atomic.
//   - SLA_BREACHED / RECYCLE_READY on a Project-Rule lead -> a single
//     SLA_WARNING notification to that fixed employee; ownership
//     never changes, since Project Rules are a hard override (per
//     the approved design) — guarded by lead_history.sla_warning_sent_at
//     so this never repeats for the same assignment.
//   - SLA_BREACHED / RECYCLE_READY on everything else -> reassign via
//     calculateLeadAssignment (current owner excluded from the
//     eligible pool, so a non-responsive employee doesn't just get
//     the same lead back) + recycle_lead_atomic.
//
// pointerEmployeeId is threaded through the loop in memory (not
// re-read from settings per lead), so multiple recycles within the
// same sweep run correctly advance round robin instead of all
// landing on the same "next" employee computed from a now-stale
// value. This assumes sweeps don't overlap (15-min schedule, runs
// should finish well under that) — no extra locking added for that.
//
// diagnostics[] records exactly what happened (or didn't) for every
// lead checked, including RPC failures that would otherwise be
// silently swallowed by a bare `continue`. Always included in the
// response, not just on error — this was added after the first real
// debugging session showed "succeeded" cron status is not enough to
// tell whether anything meaningful happened.

serve(withMonitoring("recycle-stale-leads", async () => {
  try {

    const supabase = createMonitoredClient("recycle-stale-leads");

    const { data: settings, error: settingsError } = await supabase
      .from("lead_engine_settings")
      .select("*")
      .eq("id", 1)
      .single();

    if (settingsError || !settings) {
      return new Response(
        JSON.stringify({ success: false, message: "lead_engine_settings row not found" }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    // Working calendar (2026-10-07, Step 4) — weekly off + Admin
    // non-working ranges + the master switch, one call per sweep. Failed
    // load (see loadJobWorkingCalendar): switch OFF = carry on with
    // calendar time + a warning; switch ON = skip this run (the 500 below
    // is logged as an error and alerts Admin via withMonitoring) rather
    // than recycle leads earlier than the working-day rule.
    const calendarLoad = await loadJobWorkingCalendar(
      supabase,
      async () => settings.working_days_timers_enabled === true,
      (message, context) => logAnomaly(supabase, { source: "recycle-stale-leads:working-calendar", severity: "warning", message, context })
    );
    if (calendarLoad.skipTimerWork) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_WORKING_CALENDAR", error: calendarLoad.error }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }
    const workingCalendar = calendarLoad.calendar;
    const workingDaysLabel = timerCalendar(workingCalendar) ? "working days" : "days";

    // Step 6 (2026-10-07): with the switch ON, the whole sweep rests during
    // non-working time (weekly off / Admin holiday or timer-pause range) —
    // no recycles, no warnings; timers don't count that time anyway. A 200
    // response, so withMonitoring still writes the heartbeat and the
    // watchdog doesn't raise a false "not running" alarm.
    if (timerCalendar(workingCalendar)) {
      const nonWorking = nonWorkingStatusAt(workingCalendar);
      if (nonWorking.isNonWorking) {
        return new Response(
          JSON.stringify({ success: true, skipped: "NON_WORKING_TIME", kind: nonWorking.kind, reason: nonWorking.reason, until: nonWorking.until }),
          { headers: { "Content-Type": "application/json" } }
        );
      }
    }

    // employees(is_active) joined so the multi-employee group-recycle
    // branch below can skip a deactivated member's turn without a
    // second round-trip.
    const { data: projectRulesRaw, error: rulesError } = await supabase
      .from("project_assignment_rules")
      .select("project, assigned_employee_id, employees(is_active)");

    if (rulesError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_PROJECT_RULES", error: rulesError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const projectRules = (projectRulesRaw || []).map((row) => ({
      project: row.project,
      assigned_employee_id: row.assigned_employee_id,
      employee_is_active: row.employees?.is_active ?? false
    }));

    // "This employee should never get round-robin leads for this
    // project" — consulted below only in the general (non-Project-
    // Rule) recycle branch, which is the ROUND_ROBIN half of
    // calculateLeadAssignment. The INCLUDE-rule matching this file
    // does inline (allMatchedEmployeeIds, further down) is entirely
    // separate and unaffected — exclusions never apply to a project
    // that already has a fixed-employee rule.
    const { data: projectExclusions, error: exclusionsError } = await supabase
      .from("project_exclusion_rules")
      .select("project, excluded_employee_id");

    if (exclusionsError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_PROJECT_EXCLUSIONS", error: exclusionsError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    // Employee-Project-Allowlist (2026-09-24) — a RESTRICTION, not a
    // RESERVATION. See lib/calculateLeadAssignment.ts's own comment on
    // EmployeeProjectAllowlistRule for the full rule.
    const { data: employeeAllowlists, error: allowlistError } = await supabase
      .from("employee_project_allowlist")
      .select("employee_id, project");

    if (allowlistError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_EMPLOYEE_ALLOWLISTS", error: allowlistError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    // Admin's force_reassign_lead_atomic permanently bans a
    // (lead, employee) pairing from ever coming back together via
    // automatic recycling — fetched once here, consulted below in
    // both the project-rule-group and general round-robin branches.
    // Deliberately does NOT apply to manual assignment paths
    // (Team-Leader assign/reassign, Admin Data-assign) — a human
    // consciously re-picking that employee is a different thing from
    // this lead silently cycling back to them on its own.
    const { data: forcedRemovalsRaw, error: forcedRemovalsError } = await supabase
      .from("lead_forced_removals")
      .select("lead_id, removed_employee_id");

    if (forcedRemovalsError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_FORCED_REMOVALS", error: forcedRemovalsError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const forcedRemovalsByLead = new Map<string, Set<string>>();
    (forcedRemovalsRaw || []).forEach((row) => {
      if (!forcedRemovalsByLead.has(row.lead_id)) {
        forcedRemovalsByLead.set(row.lead_id, new Set());
      }
      forcedRemovalsByLead.get(row.lead_id)!.add(row.removed_employee_id);
    });

    // For multi-employee project rules — round robin position within
    // just that project's fixed-employee group, entirely separate
    // from the company-wide pointer.
    const { data: projectPointerRows, error: projectPointerError } = await supabase
      .from("project_rule_pointers")
      .select("project, last_assigned_employee_id");

    if (projectPointerError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_PROJECT_POINTERS", error: projectPointerError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const projectPointers: Record<string, string | null> = {};
    (projectPointerRows || []).forEach((row) => {
      projectPointers[row.project] = row.last_assigned_employee_id;
    });

    const today = new Date().toISOString().split("T")[0];

    const { data: todaysAttendance, error: attendanceError } = await supabase
      .from("attendance")
      .select("employee_id")
      .eq("date", today)
      .is("shift_end_at", null);

    if (attendanceError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_TODAYS_ATTENDANCE", error: attendanceError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    // Option A Phase 1 (2026-10-08): outside recycle hours (before
    // first_half_start_time, or after sla_office_end_time + grace — see
    // lib/recycleHours.ts) nobody is eligible to RECEIVE a recycled lead,
    // even with a shift still open from earlier (nobody ends shifts).
    // Every recycle path then skips with a *_NO_ELIGIBLE_EMPLOYEE
    // diagnostic and the lead simply waits for the morning; warnings,
    // junking and the attendance nudge are unaffected.
    const withinRecycleHours = isWithinRecycleHours(
      Date.now(),
      settings.first_half_start_time,
      settings.sla_office_end_time,
      RECYCLE_ELIGIBILITY_GRACE_MINUTES
    );
    const shiftStartedEmployeeIds = withinRecycleHours
      ? new Set((todaysAttendance || []).map((row) => row.employee_id))
      : new Set();

    // Employee Leave/Holiday gap (2026-08-23) — fetched once per sweep
    // (not per-lead) into a Set, same "fetch once, look up in memory"
    // shape as projectRules/projectExclusions above. Reuses `today`
    // (already computed for the attendance check just above — kept as
    // one shared value rather than a second, separately-computed
    // "today" string). Open-ended rows (end_date IS NULL) count as
    // currently-on-leave, per employee_leave_periods' own design
    // (Point C) — the `.or(...)` covers both "still open" and "end
    // date hasn't passed yet".
    // Leave days are IST dates (2026-11-12): `today` above is the UTC date, which is a day behind from 00:00 to 05:30 IST.
    const leaveToday = istDateYmd();
    const { data: activeLeaveRows, error: leaveError } = await supabase
      .from("employee_leave_periods")
      .select("id, employee_id, start_date, end_date, open_ended_nudge_sent_at")
      .lte("start_date", leaveToday)
      .or(`end_date.is.null,end_date.gte.${leaveToday}`);

    if (leaveError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_ACTIVE_LEAVE", error: leaveError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const onLeaveEmployeeIds = ownersOnLeave(activeLeaveRows, leaveToday);

    // Leave days do not count on a lead's timers (2026-11-12): past and current leave of every owner. If this cannot be
    // read, the timers count leave days as before (a warning, the sweep goes on).
    const leaveWindowStart = istDateYmd(Date.now() - 150 * 24 * 60 * 60 * 1000);
    const { data: leaveHistoryData, error: leaveHistoryError } = await supabase
      .from("employee_leave_periods")
      .select("employee_id, start_date, end_date")
      .or(`end_date.is.null,end_date.gte.${leaveWindowStart}`)
      .limit(1000);
    if (leaveHistoryError) {
      await logAnomaly(supabase, {
        source: "recycle-stale-leads:leave-calendar",
        severity: "warning",
        message: `Leave periods could not be read, leave days count on timers this sweep (${leaveHistoryError.message})`
      });
    }
    const leaveHistoryRows = leaveHistoryData || [];
    // Return grace (2026-11-14, lib/ownerLeaveCalendar.ts): the first working days back from leave, no recycled leads.
    const returnGraceIds = employeesInReturnGrace(leaveHistoryRows, leaveToday, workingCalendar);
    // Owner on leave (2026-11-12): their leads are skipped below, counted here per owner for one log row a day.
    const ownerLeaveSkips = new Map<string, string[]>();

    // Piece 5 (2026-08-23) — two admin nudges. Both are best-effort: a
    // failure here must never block the real recycling work below, so
    // every step is wrapped and only logged, never returned as a
    // top-level error.
    try {
      const { data: admins } = await supabase
        .from("employees")
        .select("id, name")
        .eq("role", "admin")
        .eq("is_active", true);

      // Nudge 1: an open-ended leave period that's gone 14+ days
      // without Admin setting a real end date. De-duped on the row
      // itself (open_ended_nudge_sent_at) — fires once per open
      // period, not once per sweep.
      const fourteenDaysAgo = new Date();
      fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
      const fourteenDaysAgoStr = fourteenDaysAgo.toISOString().slice(0, 10);

      // activeLeaveRows also contains currently-active FIXED-date
      // leaves (end_date in the future, per the .or() above) — those
      // already have a real return date and must never get this
      // "needs a return date" nudge, hence the explicit end_date ===
      // null check here, not just open_ended_nudge_sent_at.
      const staleOpenEndedRows = (activeLeaveRows || []).filter(
        (r) => r.end_date === null && !r.open_ended_nudge_sent_at && r.start_date <= fourteenDaysAgoStr
      );

      for (const row of staleOpenEndedRows) {
        const { data: emp } = await supabase.from("employees").select("name").eq("id", row.employee_id).single();
        const daysSinceStart = Math.floor((Date.now() - new Date(row.start_date).getTime()) / (1000 * 60 * 60 * 24));

        for (const admin of admins || []) {
          await supabase.from("notification").insert({
            employee_id: admin.id,
            employee_name: admin.name || "",
            title: "Open-ended leave needs a return date",
            message: `${emp?.name || "An employee"} has been on open-ended leave for ${daysSinceStart} days — confirm or update their return date on the Leave page.`,
            type: "LEAVE_OPEN_ENDED_NUDGE",
            is_read: false
          });
        }

        await supabase
          .from("employee_leave_periods")
          .update({ open_ended_nudge_sent_at: new Date().toISOString() })
          .eq("id", row.id);
      }

      // Nudge 2: an active employee (not already marked on leave) with
      // zero attendance rows over the last 3 calendar days — might be
      // unmarked leave, might be genuine absence, Admin decides which.
      // De-duped via attendance_gap_nudge_log (no existing row an
      // absence can attach a sent-flag to, unlike Nudge 1 above) — one
      // nudge per employee per rolling 3-day window, not one per sweep.
      const threeDaysAgo = new Date();
      threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
      const threeDaysAgoStr = threeDaysAgo.toISOString().slice(0, 10);

      const { data: recentAttendance } = await supabase
        .from("attendance")
        .select("employee_id")
        .gte("date", threeDaysAgoStr);
      const recentlyPresentEmployeeIds = new Set((recentAttendance || []).map((r) => r.employee_id));

      const { data: recentNudges } = await supabase
        .from("attendance_gap_nudge_log")
        .select("employee_id")
        .gte("notified_at", threeDaysAgo.toISOString());
      const recentlyNudgedEmployeeIds = new Set((recentNudges || []).map((r) => r.employee_id));

      // role IN ('employee', 'team_leader') — the two roles that
      // actually do field/lead work and are expected to Start Shift.
      // Caught via a live preview before this ever ran for real:
      // without this filter, admin and sales_coordinator accounts
      // (who never clock in — pure oversight roles) got flagged as
      // "hasn't started a shift," which is meaningless noise, not a
      // genuine attendance gap.
      const { data: allActiveRoster } = await supabase
        .from("employees")
        .select("id, name")
        .eq("is_active", true)
        .in("role", ["employee", "team_leader"]);

      for (const emp of allActiveRoster || []) {
        if (recentlyPresentEmployeeIds.has(emp.id)) continue;
        if (onLeaveEmployeeIds.has(emp.id)) continue;
        if (recentlyNudgedEmployeeIds.has(emp.id)) continue;

        for (const admin of admins || []) {
          await supabase.from("notification").insert({
            employee_id: admin.id,
            employee_name: admin.name || "",
            title: "No attendance in 3+ days",
            message: `${emp.name || "An employee"} hasn't started a shift in at least 3 days — check if they need to be marked On Leave.`,
            type: "ATTENDANCE_GAP_NUDGE",
            is_read: false
          });
        }

        await supabase.from("attendance_gap_nudge_log").insert({ employee_id: emp.id });
      }
    } catch (nudgeErr: any) {
      console.error("recycle-stale-leads: leave-nudge step failed (non-fatal):", nudgeErr.message);
    }

    const { data: allActiveEmployees, error: employeesError } = await supabase
      .from("employees")
      .select("id, team_id")
      .eq("is_active", true)
      .eq("rr_eligible", true)
      .order("id", { ascending: true });

    if (employeesError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_ELIGIBLE_EMPLOYEES", error: employeesError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    // On leave today, in return grace, or no started shift: never a receiver (lib/ownerLeave.ts canReceiveRecycle).
    const shiftActiveEmployees = (allActiveEmployees || []).filter((employee) =>
      canReceiveRecycle(employee.id, shiftStartedEmployeeIds, returnGraceIds, onLeaveEmployeeIds)
    );
    const onLeaveReceiversExcluded = (allActiveEmployees || []).filter(
      (employee) => shiftStartedEmployeeIds.has(employee.id) && onLeaveEmployeeIds.has(employee.id)
    ).length;

    // Team-scoping lookup for recycling a Team-Leader-assigned lead
    // (see below): keyed by the CURRENT OWNER's team, not the
    // assigner's — the assigner could change teams later, but the
    // current owner's team is what "this lead belongs to this team's
    // pool" actually means at recycle time. A separate, unfiltered
    // fetch because the current owner themselves might not be
    // is_active/rr_eligible/shift-started (and so wouldn't appear in
    // allActiveEmployees at all), but we still need to know their
    // team to scope the pool correctly. Also carries is_active/name
    // now — the single/multi-employee Project Rule branches below
    // need to know whether a fixed employee is still active, and (for
    // the single-employee case) their name for the Admin-redirect
    // alert when they're not.
    const { data: allEmployeesForTeamLookup, error: teamLookupError } = await supabase
      .from("employees")
      .select("id, team_id, is_active, name");

    if (teamLookupError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_TEAM_LOOKUP", error: teamLookupError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const teamIdByEmployeeId = new Map<string, string | null>();
    const isActiveByEmployeeId = new Map<string, boolean>();
    const nameByEmployeeId = new Map<string, string>();
    (allEmployeesForTeamLookup || []).forEach((e) => {
      teamIdByEmployeeId.set(e.id, e.team_id);
      isActiveByEmployeeId.set(e.id, e.is_active);
      nameByEmployeeId.set(e.id, e.name);
    });

    // Fetched once, outside the per-lead loop below — the admin
    // roster doesn't change mid-sweep, and this is the redirect
    // target when a single-fixed-employee Project Rule's employee has
    // been deactivated (see that branch's own comment).
    const { data: activeAdmins } = await supabase
      .from("employees")
      .select("id, name")
      .eq("role", "admin")
      .eq("is_active", true);

    // Separate from activeAdmins on purpose — this is the
    // Follow-up-Stale-Recycling oversight roster (Admin + Sales
    // Coordinator both need to see a stuck-in-verification visit),
    // not the Project-Rule-stale-alert target above. Keeping them
    // apart means extending this one never silently changes who gets
    // the unrelated Project Rule notification.
    const { data: oversightStaff } = await supabase
      .from("employees")
      .select("id, name")
      .in("role", ["admin", "sales_coordinator"])
      .eq("is_active", true);

    // Smaller reads (2026-12-19, lib/recycleSweepReads.ts). "off" (also when the setting is missing or unknown) = the
    // reads below exactly as before; "shadow" = decisions from those same reads, the new reads are only compared and
    // counted; "on" = the new reads. The new NOT_INTERESTED read must come before the leads.
    // Pre-filter in the database (2026-12-19, lib/recycleSweepCandidates.ts): "on" = only the leads that could be due are
    // read, the decisions below are the same. A failed read = the full lists below, as before.
    const candidatesMode = recycleReadsMode(settings.recycle_candidates_mode);
    const picked = candidatesMode === "off" ? null : await readSweepCandidates(supabase, onLeaveEmployeeIds);
    const usePicked = candidatesMode === "on" && !picked.error;
    if (candidatesMode === "on" && picked.error) {
      await logAnomaly(supabase, { source: "recycle_candidates", severity: "warning", message: `Recycle sweep read the full lists: the pre-filtered list could not be loaded (${picked.error.message})` });
    }
    const readsMode = usePicked ? "on" : recycleReadsMode(settings.recycle_reads_mode);
    const newNotInterested = usePicked ? { data: picked.notInterested, error: null } : readsMode === "off" ? null : await readNotInterestedRows(supabase).catch((e) => ({ data: [], error: { message: String(e?.message ?? e) } }));

    // fetchAllRows (2026-09-21) — this is the nightly staleness/
    // recycling safety net itself; a bare unbounded .select() here
    // silently stopped evaluating every lead past row ~1000 once
    // `leads` crossed the PostgREST 1000-row response cap, so leads
    // assigned late in table order simply never got a staleness
    // check, warning, or recycle. .order("id") (required by
    // fetchAllRows for correct paging) is an arbitrary but stable
    // tiebreaker — it doesn't change which leads get swept, only the
    // order pages come back in.
    const { data: leads, error: leadsError } = usePicked ? { data: picked.leads, error: null } : await fetchAllRows(
      () =>
        supabase
          .from("leads")
          .select(
            `
        id,
        project,
        mobile_normalized,
        status,
        sla_deadline,
        recycle_count,
        current_owner_id,
        lead_type,
        board_stage,
        last_unjunked_at,
        is_personal_lead,
        lead_history!inner (
          id,
          assigned_at,
          outcome_at,
          is_active,
          sla_warning_sent_at,
          assigned_by_type,
          call_count,
          last_activity_at,
          paused_until,
          pause_reason,
          pause_expiry_warning_sent_at,
          pause_expired_notified_at
        )
      `,
            { count: "exact" }
          )
          // Only JUNK is excluded at the query level — CONVERTED is NOT,
          // deliberately. status='CONVERTED' alone doesn't mean genuinely
          // booked (see lib/isLeadTerminal.ts); a lead an employee marked
          // CONVERTED as a plain call-outcome, without ever reaching
          // board_stage='BOOKING', is still active and needs the same
          // staleness/recycling sweep as anything else. The real terminal
          // check (which needs board_stage, not expressible as a simple
          // PostgREST .not() filter) happens per-row in the loop below via
          // isLeadTerminal — this used to blanket-exclude CONVERTED here,
          // making the whole safety net structurally blind to a
          // premature/mistaken CONVERTED mark: that lead would never be
          // flagged or recovered, forever, even if abandoned right after.
          .neq("status", "JUNK")
          .eq("lead_history.is_active", true)
          .order("id"),
      { anomalyContext: { supabase, source: "recycle-stale-leads:leads" } }
    );

    if (leadsError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_LEADS", error: leadsError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    let recycledCount = 0;
    // Per-owner recycle cap (2026-11-13, lib/recyclePerOwnerCap.ts): recycled leads given to each employee this sweep.
    const recycleGivenThisSweep = new Map<string, number>();
    let perOwnerCapSkipped = 0;
    let junkedCount = 0;
    let junkBreakerSkipped = 0;
    let junkRefused = 0;
    let junkRefusedSkipped = 0;
    let warnedCount = 0;
    let pointerEmployeeId = settings.round_robin_pointer_employee_id;
    // Restricted-pool pointer-skip fix (2026-09-25) — see
    // lib/calculateLeadAssignment.ts's own comment on
    // nextRestrictedPoolPointerEmployeeId. Threaded through this sweep's
    // loop the same in-memory-then-persist way pointerEmployeeId already is.
    let restrictedPoolPointerEmployeeId = settings.restricted_pool_pointer_employee_id;

    // Recycle sibling guard (G1, 2026-10-17) — see lib/recycleSiblingGuard.ts.
    // Every positive lead's number, loaded once per sweep as one jsonb
    // value (no row cap). If loading fails the guard is skipped for this
    // sweep and an anomaly is logged; recycling itself is not blocked.
    const siblingGuardMode = guardMode(settings.recycle_sibling_guard_mode);
    let holdersByMobile = new Map<string, PositiveHolder[]>();
    if (siblingGuardMode !== "off") {
      const { data: holderRows, error: holderError } = await supabase.rpc("get_positive_number_holders");
      if (holderError) {
        await logAnomaly(supabase, {
          source: "recycle_sibling_guard",
          severity: "error",
          message: `Sibling guard skipped this sweep: positive holders could not be loaded (${holderError.message})`,
          context: { mode: siblingGuardMode }
        });
      } else {
        holdersByMobile = buildHolderIndex((holderRows || []) as PositiveHolder[]);
      }
    }
    const siblingGuardEvents: Array<Record<string, unknown>> = [];
    const diagnostics: any[] = [];

    // Every NOT_INTERESTED outcome, fetched once per sweep (~1k rows)
    // instead of one HEAD count request per lead inside the loop.
    const { data: notInterestedRows, error: notInterestedError } = readsMode === "on" ? newNotInterested : await fetchAllRows(
      () =>
        supabase
          .from("lead_history")
          .select("lead_id, assigned_at", { count: "exact" })
          .eq("outcome", "NOT_INTERESTED")
          .order("id"),
      { anomalyContext: { supabase, source: "recycle-stale-leads:notInterested" } }
    );

    if (notInterestedError) {
      return new Response(
        JSON.stringify({ success: false, step: "FETCH_NOT_INTERESTED", error: notInterestedError.message }),
        { headers: { "Content-Type": "application/json" }, status: 500 }
      );
    }

    const notInterestedAssignedAtByLead = new Map<string, number[]>();
    for (const row of notInterestedRows || []) {
      const list = notInterestedAssignedAtByLead.get(row.lead_id) || [];
      list.push(new Date(row.assigned_at).getTime());
      notInterestedAssignedAtByLead.set(row.lead_id, list);
    }

    // Reminder hold (G5 fix, 2026-10-29) — see lib/reminderHold.ts. The latest
    // follow-up reminder per assignment, loaded once per sweep. "off" (also when
    // the setting does not exist yet) loads nothing and changes nothing; "shadow"
    // only records what it would have done; "enforce" moves the inactivity clock.
    const holdMode = reminderHoldMode(settings.reminder_hold_mode);
    const holdMaxDays = reminderHoldMaxDays(settings.reminder_hold_max_days);
    const latestReminderByHistory = new Map<string, string>();
    const reminderHoldEvents: Record<string, unknown>[] = [];
    if (holdMode !== "off") {
      const since = new Date(Date.now() - (holdMaxDays + 30) * 24 * 60 * 60 * 1000).toISOString();
      const { data: reminderRows, error: reminderError } = await fetchAllRows(
        () =>
          supabase
            .from("lead_notes")
            .select("lead_history_id, reminder_at", { count: "exact" })
            .not("reminder_at", "is", null)
            .gte("reminder_at", since)
            .order("id"),
        { anomalyContext: { supabase, source: "recycle-stale-leads:reminders" } }
      );
      if (reminderError) {
        await logAnomaly(supabase, {
          source: "reminder_hold",
          severity: "warning",
          message: `Reminder hold skipped this sweep: reminders could not be loaded (${reminderError.message})`,
          context: { mode: holdMode }
        });
      } else {
        for (const row of reminderRows || []) {
          if (!row.lead_history_id || !row.reminder_at) continue;
          const prev = latestReminderByHistory.get(row.lead_history_id);
          if (!prev || Date.parse(row.reminder_at) > Date.parse(prev)) latestReminderByHistory.set(row.lead_history_id, row.reminder_at);
        }
      }
    }

    // Junk refusals (2026-11-02): a lead a DB guard refused in the last 24 hours is
    // not tried again, so each refused lead is logged at most once a day and never
    // uses up the per-sweep junk cap. Loaded only while auto-junk is on; if it cannot
    // be loaded the sweep just tries those leads again, nothing else changes.
    const recentlyRefused = new Set<string>();
    if (autoJunkDecision(settings, 0) !== "SKIP_DISABLED") {
      const { data: refusedRows, error: refusedError } = await fetchAllRows(
        () =>
          supabase
            .from("lead_guard_events")
            .select("lead_id", { count: "exact" })
            .eq("action", "JUNK_REFUSED")
            .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
            .order("id"),
        { anomalyContext: { supabase, source: "recycle-stale-leads:junk-refusals" } }
      );
      if (refusedError) {
        await logAnomaly(supabase, {
          source: "junk_refusals",
          severity: "warning",
          message: `Recent junk refusals could not be loaded, those leads are tried again this sweep (${refusedError.message})`
        });
      } else {
        for (const row of refusedRows || []) {
          if (row.lead_id) recentlyRefused.add(row.lead_id);
        }
      }
    }

    // Restore hold (2026-10-30) — see lib/restoreHold.ts. Open protection
    // windows (positive-junk restore / reassign keeping state), loaded once per
    // sweep. "off" (also when the setting does not exist yet) loads nothing and
    // changes nothing; "shadow" only records; "enforce" skips the recycle/junk.
    const restoreMode = restoreHoldMode(settings.restore_hold_mode);
    const protectedUntilByLead = new Map<string, string>();
    const restoreHoldEvents: Record<string, unknown>[] = [];
    if (restoreMode !== "off") {
      const { data: protectRows, error: protectError } = await fetchAllRows(
        () =>
          supabase
            .from("lead_restore_log")
            .select("lead_id, protected_until", { count: "exact" })
            .is("undone_at", null)
            .gt("protected_until", new Date().toISOString())
            .order("id"),
        { anomalyContext: { supabase, source: "recycle-stale-leads:restore-protection" } }
      );
      if (protectError) {
        await logAnomaly(supabase, {
          source: "restore_hold",
          severity: "warning",
          message: `Restore hold skipped this sweep: protection windows could not be loaded (${protectError.message})`,
          context: { mode: restoreMode }
        });
      } else {
        for (const row of protectRows || []) {
          if (!row.lead_id || !row.protected_until) continue;
          const prev = protectedUntilByLead.get(row.lead_id);
          if (!prev || Date.parse(row.protected_until) > Date.parse(prev)) protectedUntilByLead.set(row.lead_id, row.protected_until);
        }
      }
    }

    // A lead's NOT_INTERESTED count and status, in one place: used by the loop below and, for the smaller reads, to know
    // which leads may get a new owner.
    const statusOf = (lead, activeHistory, niByLead: Map<string, number[]>) => {
      // Bounded to lead_history rows created at-or-after the lead's
      // most recent unjunk_and_reassign_lead_atomic recovery (if
      // any) — a manual recovery is a deliberate "this deserves a
      // genuine fresh start" decision, and without this bound, a
      // lead junked partly for repeat-NOT_INTERESTED would just
      // immediately re-trigger JUNK_ELIGIBLE on the very next sweep,
      // defeating the whole recovery feature. Nothing in lead_history
      // itself is altered or deleted — the full audit trail (including
      // pre-recovery NOT_INTERESTED outcomes) stays exactly as it was.
      //
      // Counted in memory from notInterestedAssignedAtByLead (fetched
      // once per sweep, above the loop) — same rows, same
      // assigned_at > last_unjunked_at bound as the per-lead HEAD
      // count this replaced (2026-10-03), which fired ~4,000 requests
      // per sweep and coincided with live 503s for other callers.
      const unjunkedAtMs = lead.last_unjunked_at ? new Date(lead.last_unjunked_at).getTime() : null;
      const notInterestedCount = (niByLead.get(lead.id) || []).filter(
        (assignedAtMs) => unjunkedAtMs === null || assignedAtMs > unjunkedAtMs
      ).length;

      // slaFor(null) is exactly the old call; slaFor(hold) adds the reminder hold.
      // Leave days do not count (2026-11-12): the owner's own leave is off-time on this lead's clocks, and a NEW lead's
      // stored SLA deadline moves on past it. See lib/ownerLeaveCalendar.ts.
      const leadCalendar = ownerCalendar(workingCalendar, leaveHistoryRows, lead.current_owner_id, leaveToday);
      const leadSlaDeadline = leaveAdjustedSlaDeadline(workingCalendar, leaveHistoryRows, lead.current_owner_id, leaveToday, activeHistory.assigned_at, lead.sla_deadline);
      const slaFor = (hold: { next_reminder_at: string; reminder_hold_max_days: number } | null) => calculateSLAStatus(
        {
          ...(hold ?? {}),
          status: lead.status,
          sla_deadline: leadSlaDeadline,
          recycle_count: lead.recycle_count,
          lead_type: lead.lead_type,
          call_count: activeHistory.call_count,
          board_stage: lead.board_stage,
          paused_until: activeHistory.paused_until,
          last_activity_at: activeHistory.last_activity_at,
          pause_reason: activeHistory.pause_reason,
          assigned_at: activeHistory.assigned_at
        },
        activeHistory.outcome_at,
        notInterestedCount || 0,
        // Employee Leave/Holiday gap (2026-08-23) — when true,
        // calculateSLAStatus short-circuits the Follow-up inactivity
        // branch to FOLLOWUP_WITHIN_WINDOW regardless of
        // daysSinceActivity, which also means the day-3 warning
        // notification below never fires for it (slaStatus simply
        // never becomes FOLLOWUP_INACTIVITY_WARNING) — one flag closes
        // both the recycle-prevention and the warning-suppression,
        // no separate skip needed here.
        onLeaveEmployeeIds.has(lead.current_owner_id),
        // Personal lead (2026-09-23) — this is the actual enforcement
        // engine, so this is where "no SLA timer, ever" genuinely gets
        // honored, not just the UI badge. calculateSLAStatus returns
        // NOT_APPLICABLE immediately, which this sweep already treats
        // as a complete no-op (same as any terminal/paused lead) —
        // confirmed by reading every branch below that acts on
        // slaStatus, none of which match NOT_APPLICABLE.
        lead.is_personal_lead,
        // Working calendar (Step 4) — only changes anything when the
        // master switch is ON (Follow-up inactivity clock only). Includes the owner's leave (2026-11-12).
        leadCalendar
      );

      // Reminder hold (G5 fix): only "enforce" uses the held status; any lead
      // the hold would save is recorded (once a day) in lead_guard_events.
      const reminderAt = holdMode !== "off" ? latestReminderByHistory.get(activeHistory.id) ?? null : null;
      const slaStatusPlain = slaFor(null);
      const slaStatusHeld = reminderAt ? slaFor({ next_reminder_at: reminderAt, reminder_hold_max_days: holdMaxDays }) : slaStatusPlain;
      const slaStatus = holdMode === "enforce" ? slaStatusHeld : slaStatusPlain;
      return { notInterestedCount, reminderAt, slaStatusPlain, slaStatusHeld, slaStatus };
    };
    // "on" only: the statuses the previous owners were read for, so a lead that falls due while the sweep runs waits for
    // the next sweep instead of being given without its previous owners. Empty otherwise.
    const statusByLead = new Map<string, ReturnType<typeof statusOf>>();

    // Previous owners (2026-10-09) — every ended assignment of a lead still
    // in this sweep, fetched once, so a recycle never hands a lead back to
    // someone who already owned it (see lib/pickRecycleOwner.ts). If this
    // fetch fails the sweep carries on with the old current-owner-only
    // exclusion rather than stopping recycling.
    let previousOwnersByLead = new Map<string, Map<string, number>>();
    const activeAssignedAtByLead = new Map((leads || []).map((l) => [l.id, l.lead_history[0]?.assigned_at]));
    const anyReceiver = shiftStartedEmployeeIds.size > 0;
    if (readsMode === "on") {
      for (const lead of leads || []) {
        if (lead.lead_history[0]) statusByLead.set(lead.id, statusOf(lead, lead.lead_history[0], notInterestedAssignedAtByLead));
      }
    }
    const newPreviousOwners = readsMode === "on"
      ? await readPreviousOwners(supabase, [...statusByLead].filter(([, st]) => OWNER_PICK_STATUSES.has(st.slaStatus)).map(([id]) => id), activeAssignedAtByLead, anyReceiver)
      : null;
    const { data: endedHistoryRows, error: endedHistoryError } = newPreviousOwners ? { data: null, error: newPreviousOwners.error } : await fetchAllRows(
      () =>
        supabase
          .from("lead_history")
          .select("lead_id, employee_id, assigned_at", { count: "exact" })
          .eq("is_active", false)
          .order("id"),
      { anomalyContext: { supabase, source: "recycle-stale-leads:previousOwners" } }
    );
    if (endedHistoryError) {
      await logAnomaly(supabase, {
        source: "recycle_prev_owner_fallback",
        severity: "warning",
        message: "Previous-owner list could not be loaded; this sweep excluded only the current owner",
        context: { error: endedHistoryError.message }
      });
    } else {
      previousOwnersByLead = newPreviousOwners ? newPreviousOwners.owners : buildPreviousOwnerEndTimes(endedHistoryRows || [], activeAssignedAtByLead);
    }

    // "shadow": counts only, and nothing here can stop or change the sweep.
    let readsSummary = null;
    if (readsMode === "shadow") {
      try {
        readsSummary = await compareSweepReads({
          supabase, leads: leads || [], newNotInterested, statusOf, activeAssignedAtByLead, anyReceiver,
          oldNotInterested: notInterestedAssignedAtByLead, oldPreviousOwners: endedHistoryError ? null : previousOwnersByLead
        });
      } catch (e) {
        readsSummary = { failed: "compare" };
        console.error("recycle reads shadow:", e?.message);
      }
      console.log(`recycle reads shadow: ${JSON.stringify(readsSummary)}`);
      if (readsSummary.differences) {
        await logAnomaly(supabase, {
          source: "recycle_reads_shadow",
          severity: "warning",
          message: "Recycle sweep: the smaller reads gave a different answer (shadow, decisions not affected)",
          context: readsSummary
        });
      }
    }
    let candidatesSummary = null;
    if (candidatesMode === "shadow") {
      try {
        candidatesSummary = compareCandidates({ leads: leads || [], picked, onLeave: onLeaveEmployeeIds, statusOf: (lead, active) => statusOf(lead, active, notInterestedAssignedAtByLead) });
      } catch (e) {
        candidatesSummary = { failed: "compare", missed: 0 };
        console.error("recycle candidates shadow:", e?.message);
      }
      console.log(`recycle candidates shadow: ${JSON.stringify(candidatesSummary)}`);
      if (candidatesSummary.missed) {
        await logAnomaly(supabase, {
          source: "recycle_candidates_shadow",
          severity: "warning",
          message: "Recycle sweep: the database pre-filter left out leads that are due (shadow, decisions not affected)",
          context: candidatesSummary
        });
      }
    }
    const prevOwnerFallbacks: { lead: string; excluded: number }[] = [];

    let cappedRecycleAttempts = 0;
    let slaBreachedRecycleAttempts = 0;

    // Oldest-activity first, so the capped backlog drains longest-
    // stuck leads first (null last_activity_at last). Only changes the
    // order leads are visited in — no lead's own decision depends on it.
    const activityTime = (lead) => {
      const at = lead.lead_history[0]?.last_activity_at;
      return at ? new Date(at).getTime() : Number.POSITIVE_INFINITY;
    };
    const sweepOrder = orderSlaCandidatesByDeadline([...(leads || [])].sort((a, b) => activityTime(a) - activityTime(b)));

    for (const lead of sweepOrder) {

      const activeHistory = lead.lead_history[0];

      if (!activeHistory) {
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "no active lead_history row" });
        continue;
      }

      // Owner on leave (2026-11-12): before anything else, so no recycle, junk, SLA warning or pause / visit-lock
      // notice can happen for any of their leads (LEAD and DATA). The guards below never see these leads.
      const leaveSkip = ownerLeaveSkipReason(lead.current_owner_id, onLeaveEmployeeIds);
      if (leaveSkip) {
        const ids = ownerLeaveSkips.get(lead.current_owner_id) ?? [];
        ids.push(lead.id);
        ownerLeaveSkips.set(lead.current_owner_id, ids);
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: leaveSkip });
        continue;
      }

      // Genuinely-terminal check — JUNK is already excluded at the
      // query level above, this only needs to catch a genuinely-
      // Booked lead (status=CONVERTED AND board_stage=BOOKING) now
      // that the query intentionally lets CONVERTED-but-not-booked
      // leads through. A real Booking is done, nothing left to sweep.
      if (isLeadTerminal(lead.status, lead.board_stage)) {
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "genuinely terminal (booked or junked)" });
        continue;
      }

      // Pause-expiry notifications (Snooze / Visit-Lock /
      // Visit-Pending-Verification) — runs independently of the
      // slaStatus branching below. A lead that's still PAUSED
      // (paused_until in the future) still needs its heads-up here,
      // and a lead whose pause just lapsed needs its expired-notice
      // regardless of what the rest of this sweep decides to do with
      // it.
      if (activeHistory.paused_until) {

        const pausedUntilDate = new Date(activeHistory.paused_until);
        const isVisitLock = activeHistory.pause_reason === "VISIT_LOCK";
        const isPendingVerification = activeHistory.pause_reason === "VISIT_PENDING_VERIFICATION";
        const reasonLabel = isVisitLock ? "Visit-lock" : "Snooze";
        const msUntilExpiry = pausedUntilDate.getTime() - Date.now();
        const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

        // The "3 days before" heads-up doesn't make sense for
        // Pending-Verification — its whole window IS 3 days, so
        // "3 days before expiry" is effectively "right now, at
        // creation." Only the SNOOZE/VISIT_LOCK reasons get a
        // heads-up; Pending-Verification only ever fires its
        // "expired, go act on it" notice below.
        // Step 6: with the switch ON, "3 days before" counts working
        // days, and the heads-up waits for the 9 AM-8 PM working-day
        // window (held, not dropped — the sent flag stays unset until it
        // actually goes out). OFF = exactly the old condition.
        if (
          !isPendingVerification &&
          msUntilExpiry > 0 &&
          timerMsUntil(workingCalendar, pausedUntilDate) <= threeDaysMs &&
          isNotificationWindowOpen(workingCalendar) &&
          !activeHistory.pause_expiry_warning_sent_at
        ) {

          const { data: employee } = await supabase
            .from("employees")
            .select("name")
            .eq("id", lead.current_owner_id)
            .single();

          await supabase.from("notification").insert({
            employee_id: lead.current_owner_id,
            employee_name: employee?.name || "",
            title: `${reasonLabel} ending soon`,
            message: isVisitLock
              ? `Your Visit-lock on a lead is ending soon (${pausedUntilDate.toDateString()}) — schedule a revisit before then or it may be reassigned to another team member.`
              : `Your Snooze on a lead is ending soon (${pausedUntilDate.toDateString()}) — follow up before then.`,
            type: "PAUSE_EXPIRY_WARNING",
            is_read: false,
            // Notification-Call-Action (2026-09-23) -- see
            // check-lead-reminders' own comment on this field.
            related_lead_id: lead.id
          });

          await supabase
            .from("lead_history")
            .update({ pause_expiry_warning_sent_at: new Date().toISOString() })
            .eq("id", activeHistory.id);

          diagnostics.push({ leadId: lead.id, action: "PAUSE_EXPIRY_WARNED", pauseReason: activeHistory.pause_reason });

        } else if (msUntilExpiry <= 0 && !activeHistory.pause_expired_notified_at) {

          if (isPendingVerification) {

            // The employee already did their part (marked the visit)
            // — nudging them again would be the wrong signal. The
            // actionable party here is Admin/Sales Coordinator, who
            // haven't verified (or denied) it in 3 days.
            const { data: owner } = await supabase
              .from("employees")
              .select("name")
              .eq("id", lead.current_owner_id)
              .single();

            for (const staff of oversightStaff || []) {
              await supabase.from("notification").insert({
                employee_id: staff.id,
                employee_name: staff.name || "",
                title: "Visit pending verification",
                message: `A visit for "${lead.project || lead.id}" by ${owner?.name || "an employee"} has been pending verification for 3+ days — please verify or deny it.`,
                type: "VISIT_VERIFICATION_OVERDUE",
                is_read: false
              });
            }

          } else {

            const { data: employee } = await supabase
              .from("employees")
              .select("name")
              .eq("id", lead.current_owner_id)
              .single();

            await supabase.from("notification").insert({
              employee_id: lead.current_owner_id,
              employee_name: employee?.name || "",
              title: `${reasonLabel} ended`,
              message: isVisitLock
                ? "Your Visit-lock on a lead has ended — follow up today or it may be reassigned to another team member."
                : "Your Snooze on a lead has ended — follow up today.",
              type: "PAUSE_EXPIRED",
              is_read: false,
              // Notification-Call-Action (2026-09-23) -- see
              // check-lead-reminders' own comment on this field.
              related_lead_id: lead.id
            });

          }

          // last_activity_at reset right here, at the exact moment a
          // pause's expiry is first noticed — without this, a
          // VISIT_LOCK/SNOOZE that ran its full duration with zero
          // further employee activity (the normal case — that's the
          // whole point of a pause) would carry a last_activity_at
          // from whenever the pause STARTED, weeks/months stale by
          // the time it ends. calculateSLAStatus would then see that
          // huge gap the instant PAUSED stops applying and jump
          // straight to FOLLOWUP_INACTIVITY_RECYCLE_READY, skipping
          // the 3-day warning phase entirely. Resetting here gives
          // the inactivity clock a fresh, fair start from the actual
          // expiry moment instead.
          await supabase
            .from("lead_history")
            .update({
              pause_expired_notified_at: new Date().toISOString(),
              last_activity_at: new Date().toISOString()
            })
            .eq("id", activeHistory.id);

          diagnostics.push({ leadId: lead.id, action: "PAUSE_EXPIRED_NOTIFIED", pauseReason: activeHistory.pause_reason });

        }

      }

      // Personal lead (2026-09-23) — structural, redundant guarantee on
      // top of calculateSLAStatus's own isPersonalLead short-circuit
      // (which already makes JUNK_ELIGIBLE/RECYCLE_READY/etc.
      // structurally unreachable for one of these). This skips the
      // ENTIRE recycling-decision path below — the notInterestedCount
      // query, calculateSLAStatus itself, every action branch — for
      // any is_personal_lead lead, so no future change to that
      // function's internal check ordering could ever let a personal
      // lead get recycled or flagged, even by accident. Deliberately
      // placed AFTER the pause-expiry-notification block above, not
      // before it: a personal lead can still be Snoozed by its owner
      // like any other lead, and that's a reminder the employee chose
      // for themselves, not an urgency/recycling mechanism imposed on
      // them — unrelated to this guarantee, so left running normally.
      if (lead.is_personal_lead) {
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "personal lead — no SLA/recycling ever" });
        continue;
      }

      const { notInterestedCount, reminderAt, slaStatusPlain, slaStatusHeld, slaStatus } =
        statusByLead.get(lead.id) ?? statusOf(lead, activeHistory, notInterestedAssignedAtByLead);
      if (
        slaStatusHeld !== slaStatusPlain &&
        (slaStatusPlain === "JUNK_ELIGIBLE" || slaStatusPlain === "FOLLOWUP_INACTIVITY_RECYCLE_READY")
      ) {
        reminderHoldEvents.push({
          leadId: lead.id,
          leadHistoryId: activeHistory.id,
          leadOwner: lead.current_owner_id,
          project: lead.project,
          mode: holdMode,
          message: holdMode === "enforce" ? "REMINDER_HOLD skipped" : "REMINDER_HOLD would skip",
          would: slaStatusPlain === "JUNK_ELIGIBLE" ? "junk" : "recycle",
          statusWithout: slaStatusPlain,
          statusWith: slaStatusHeld,
          reminderAt,
          lastActivityAt: activeHistory.last_activity_at
        });
      }

      // Restore hold (2026-10-30): a recycle / junk due inside the lead's
      // protection window is recorded (once a day) and, in "enforce", skipped:
      // the lead stays with its owner and is looked at again next sweep.
      const protectedUntil = restoreMode !== "off" ? protectedUntilByLead.get(lead.id) ?? null : null;
      if (protectedUntil && restoreHoldApplies(slaStatus, lead.lead_type, protectedUntil)) {
        restoreHoldEvents.push({
          leadId: lead.id,
          leadHistoryId: activeHistory.id,
          leadOwner: lead.current_owner_id,
          project: lead.project,
          mode: restoreMode,
          message: restoreMode === "enforce" ? "RESTORE_HOLD skipped" : "RESTORE_HOLD would skip",
          would: slaStatus === "JUNK_ELIGIBLE" ? "junk" : "recycle",
          status: slaStatus,
          protectedUntil,
          lastActivityAt: activeHistory.last_activity_at
        });
        if (restoreMode === "enforce") {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "RESTORE_HOLD", slaStatus, protectedUntil });
          continue;
        }
      }

      if (slaStatus === "JUNK_ELIGIBLE") {

        // Kill switch + per-sweep circuit breaker (2026-10-16) — see
        // lib/autoJunkGuard.ts. A skipped lead stays with its owner
        // unchanged and is re-evaluated on the next sweep.
        if (recentlyRefused.has(lead.id)) {
          junkRefusedSkipped++;
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "JUNK_REFUSED_RECENTLY", slaStatus });
          continue;
        }

        const junkDecision = autoJunkDecision(settings, junkedCount);
        if (junkDecision !== "JUNK") {
          if (junkDecision === "SKIP_BREAKER") junkBreakerSkipped++;
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: junkDecision, slaStatus });
          continue;
        }

        const { error: junkError } = await supabase.rpc("mark_lead_junk_atomic", {
          p_lead_id: lead.id,
          p_lead_history_id: activeHistory.id,
          p_reason: lead.recycle_count >= 3 ? "max recycles reached" : "repeat NOT_INTERESTED"
        });

        if (junkError) {
          diagnostics.push({
            leadId: lead.id,
            action: "JUNK_FAILED",
            slaStatus,
            notInterestedCount: notInterestedCount || 0,
            error: junkError.message
          });
        } else {
          // A DB guard may have refused: the call returns normally either way.
          const { data: afterJunk } = await supabase.from("leads").select("status").eq("id", lead.id).maybeSingle();
          if (junkAttemptResult(afterJunk?.status) === "REFUSED") {
            junkRefused++;
            diagnostics.push({
              leadId: lead.id,
              action: "JUNK_REFUSED",
              slaStatus,
              notInterestedCount: notInterestedCount || 0
            });
          } else {
            junkedCount++;
            diagnostics.push({
              leadId: lead.id,
              action: "JUNKED",
              slaStatus,
              notInterestedCount: notInterestedCount || 0
            });
          }
        }

        continue;

      }

      if (slaStatus === "PAUSED") {
        diagnostics.push({
          leadId: lead.id,
          action: "SKIPPED",
          reason: "paused",
          pauseReason: activeHistory.pause_reason,
          pausedUntil: activeHistory.paused_until
        });
        continue;
      }

      // Follow-up-Stale-Recycling day-3 mark — a flat notify-only
      // step, deliberately NOT routed through the project-rule/
      // round-robin branches below (those only matter for the actual
      // day-6 RECYCLE decision). Applies uniformly regardless of how
      // this lead was assigned. Reuses sla_warning_sent_at — safe
      // because a lead only ever reaches exactly one of this branch,
      // the single-fixed-Project-Rule branch, or neither, per sweep
      // (mutually exclusive via `continue`), so there's no double
      // meaning collision on the same lead_history row.
      if (slaStatus === "FOLLOWUP_INACTIVITY_WARNING") {

        if (!activeHistory.sla_warning_sent_at) {

          const { data: employee } = await supabase
            .from("employees")
            .select("name")
            .eq("id", lead.current_owner_id)
            .single();

          await supabase.from("notification").insert({
            employee_id: lead.current_owner_id,
            employee_name: employee?.name || "",
            title: "Follow-up needs attention",
            message: `A lead in your Follow-up/Visit list hasn't had any activity in ${FOLLOWUP_INACTIVITY_WARNING_DAYS} ${workingDaysLabel} — follow up soon or it may be reassigned to another team member.`,
            type: "SLA_WARNING",
            is_read: false,
            // Notification-Call-Action (2026-09-23) -- see
            // check-lead-reminders' own comment on this field.
            related_lead_id: lead.id
          });

          await supabase
            .from("lead_history")
            .update({ sla_warning_sent_at: new Date().toISOString() })
            .eq("id", activeHistory.id);

          warnedCount++;
          diagnostics.push({ leadId: lead.id, action: "WARNED", slaStatus, scope: "FOLLOWUP_INACTIVITY" });

        } else {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "follow-up inactivity, already warned" });
        }

        continue;

      }

      if (
        slaStatus !== "SLA_BREACHED" &&
        slaStatus !== "RECYCLE_READY" &&
        slaStatus !== "DATA_MAX_ATTEMPTS_REACHED" &&
        slaStatus !== "FOLLOWUP_INACTIVITY_RECYCLE_READY"
      ) {
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: `slaStatus=${slaStatus}` });
        continue;
      }

      // Auto-recycle kill switch (2026-10-16) — covers both the
      // project-rule and the round-robin recycle paths below.
      if (!autoRecycleEnabled(settings)) {
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "AUTO_RECYCLE_DISABLED", slaStatus });
        continue;
      }

      // Recycle sibling guard (G1) — the same number is positive with
      // someone, so this copy must not go to a third employee. Runs
      // before both recycle paths below. Shadow mode only records what
      // it would do; enforce acts and skips the normal recycle.
      const siblingDecision = decideSiblingGuard(
        { ...lead, pause_reason: activeHistory.pause_reason },
        holdersByMobile,
        onLeaveEmployeeIds,
        siblingGuardMode
      );
      if (siblingDecision.action !== "NONE") {
        const holder = siblingDecision.holder;
        const event: Record<string, unknown> = {
          lead: lead.id.slice(0, 8),
          leadId: lead.id,
          leadOwner: lead.current_owner_id,
          project: lead.project,
          action: siblingDecision.action,
          holder: holder.lead_id.slice(0, 8),
          holderOwner: holder.owner_id,
          slaStatus
        };
        if (siblingDecision.action === "HOLD") event.reason = siblingDecision.reason;
        siblingGuardEvents.push(event);

        if (siblingGuardMode === "enforce") {
          if (siblingDecision.action === "MERGE_INTO") {
            const { error: mergeError } = await supabase.rpc("merge_recycled_copy_into_holder", {
              p_keep_lead_id: holder.lead_id,
              p_drop_lead_id: lead.id
            });
            event.result = mergeError ? `failed: ${mergeError.message}` : "merged";
            diagnostics.push({ leadId: lead.id, action: mergeError ? "SIBLING_MERGE_FAILED" : "SIBLING_MERGED", holderLeadId: holder.lead_id, error: mergeError?.message });
          } else if (siblingDecision.action === "ASSIGN_TO_HOLDER") {
            // Pointers are passed through unchanged — the holder was not
            // picked by rotation, so nobody's turn is used up.
            const { error: assignError } = await supabase.rpc("recycle_lead_atomic", {
              p_lead_id: lead.id,
              p_old_lead_history_id: activeHistory.id,
              p_new_employee_id: holder.owner_id,
              p_next_pointer_employee_id: pointerEmployeeId,
              p_next_restricted_pool_pointer_employee_id: restrictedPoolPointerEmployeeId,
              p_recycle_reason: slaStatus
            });
            event.result = assignError ? `failed: ${assignError.message}` : "assigned";
            if (!assignError) {
              recycledCount++;
              recordRecycleGiven(recycleGivenThisSweep, holder.owner_id);
            }
            diagnostics.push({ leadId: lead.id, action: assignError ? "SIBLING_ASSIGN_FAILED" : "SIBLING_ASSIGNED", newEmployeeId: holder.owner_id, error: assignError?.message });
          } else {
            event.result = "not recycled";
            diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: siblingDecision.action === "HOLD" ? `SIBLING_HOLD_${siblingDecision.reason}` : "SIBLING_KEEP", slaStatus });
          }
          continue;
        }
      }

      // sla_deadline itself is computed inside recycle_lead_atomic now
      // (working-hours-aware, via compute_working_hours_sla_deadline;
      // stays null for lead_type='DATA', same as before — DATA leads
      // recycle on attempt-count, not time, see calculateSLAStatus) —
      // this Edge Function doesn't compute or pass it anymore.

      const normalizedProject = String(lead.project || "").trim().toLowerCase();

      const allMatchedEmployeeIds = Array.from(
        new Set(
          (projectRules || [])
            .filter((rule) => String(rule.project || "").trim().toLowerCase() === normalizedProject)
            .map((rule) => rule.assigned_employee_id)
        )
      );

      if (allMatchedEmployeeIds.length === 1) {

        // Single fixed employee — hard override, never reassigned
        // away, unchanged from the original design. Escalate once,
        // never repeat for this same assignment. Notifies
        // lead.current_owner_id (not the rule row's employee id
        // directly) — in this single-employee case they're always the
        // same in practice, but this is the actually-correct signal:
        // whoever currently holds the lead is who needs the nudge —
        // UNLESS that employee has since been deactivated, in which
        // case they can't log in to ever see it, and this lead would
        // just sit stuck forever with nobody able to act (ownership
        // never auto-reassigns away from a single-fixed-employee
        // rule, by design). The alert goes to Admin(s) instead in
        // that case — they're the ones who can actually fix the stale
        // Project Rule.
        const fixedEmployeeIsActive = isActiveByEmployeeId.get(lead.current_owner_id) ?? false;

        if (!activeHistory.sla_warning_sent_at) {

          await supabase
            .from("lead_history")
            .update({ sla_warning_sent_at: new Date().toISOString() })
            .eq("id", activeHistory.id);

          if (fixedEmployeeIsActive) {

            const { data: employee } = await supabase
              .from("employees")
              .select("name")
              .eq("id", lead.current_owner_id)
              .single();

            await supabase.from("notification").insert({
              employee_id: lead.current_owner_id,
              employee_name: employee?.name || "",
              title: "Lead needs follow-up",
              message: "A lead assigned to you via a Project Rule is past its SLA window — please follow up.",
              type: "SLA_WARNING",
              is_read: false,
              // Notification-Call-Action (2026-09-23) -- see
              // check-lead-reminders' own comment on this field.
              related_lead_id: lead.id
            });

          } else {

            const employeeName = nameByEmployeeId.get(lead.current_owner_id) || "Unknown";

            for (const admin of activeAdmins || []) {
              await supabase.from("notification").insert({
                employee_id: admin.id,
                employee_name: admin.name || "",
                title: "Project Rule points to a deactivated employee",
                message: `"${lead.project}"'s fixed employee (${employeeName}) is deactivated — a lead is stuck past its SLA window. Update or remove the Project Rule to unstick it.`,
                type: "PROJECT_RULE_STALE",
                is_read: false
              });
            }

          }

          warnedCount++;
          diagnostics.push({
            leadId: lead.id,
            action: "WARNED",
            slaStatus,
            project: lead.project,
            notifiedAdminInstead: !fixedEmployeeIsActive
          });

        } else {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "project rule, already warned" });
        }

        continue;

      }

      if (allMatchedEmployeeIds.length > 1) {

        // Multiple fixed employees for this project — SLA breach
        // rotates within just this group (current/non-responsive
        // owner excluded, only currently shift-active members
        // considered — a project rule bypasses the rr_eligible pool
        // gate entirely by design, but someone who hasn't clocked in
        // still can't realistically respond right now — and a
        // deactivated member never can, regardless of shift). Never
        // escapes to the system-wide pool. Mirrors team-scoped
        // recycling's shape exactly.
        const groupPoolEmployees = allMatchedEmployeeIds.filter(
          (id) =>
            id !== lead.current_owner_id &&
            canReceiveRecycle(id, shiftStartedEmployeeIds, returnGraceIds, onLeaveEmployeeIds) &&
            (isActiveByEmployeeId.get(id) ?? false) &&
            !(forcedRemovalsByLead.get(lead.id)?.has(id))
        );

        if (groupPoolEmployees.length === 0) {
          diagnostics.push({
            leadId: lead.id,
            action: "SKIPPED",
            reason: "PROJECT_RULE_GROUP_NO_ELIGIBLE_EMPLOYEE",
            slaStatus,
            project: lead.project
          });
          continue;
        }

        const lastProjectPointer = projectPointers[normalizedProject] ?? null;
        // Previous owners left out too (lib/pickRecycleOwner.ts); the
        // project pointer rotation itself is unchanged.
        const projectPick = pickRecycleOwnerCapped(groupPoolEmployees, previousOwnersByLead.get(lead.id), recycleGivenThisSweep, (pool) => {
          const lastIndex = pool.findIndex((id) => id === lastProjectPointer);
          const nextIndex = lastIndex === -1 ? 0 : (lastIndex + 1) % pool.length;
          return pool[nextIndex] ?? null;
        });
        if (projectPick.capped) {
          // Every group member this lead may go to already got its share this sweep: it stays put, next sweep tries again.
          perOwnerCapSkipped++;
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "PER_OWNER_CAP_REACHED", slaStatus });
          continue;
        }
        if (!projectPick.employeeId) {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "PROJECT_RULE_GROUP_NO_ELIGIBLE_EMPLOYEE", slaStatus, project: lead.project });
          continue;
        }
        if (projectPick.usedFallback) prevOwnerFallbacks.push({ lead: lead.id.slice(0, 8), excluded: projectPick.excludedCount });
        const nextEmployeeId = projectPick.employeeId as string;

        if (CAPPED_RECYCLE_STATUSES.has(slaStatus)) {
          if (cappedRecycleAttempts >= BACKLOG_RECYCLE_CAP_PER_SWEEP) {
            diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "BACKLOG_RECYCLE_CAP_REACHED", slaStatus });
            continue;
          }
          cappedRecycleAttempts++;
        }
        if (slaStatus === "SLA_BREACHED") {
          if (slaBreachedRecycleAttempts >= SLA_BREACHED_RECYCLE_CAP_PER_SWEEP) {
            diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "SLA_BREACHED_CAP_REACHED", slaStatus });
            continue;
          }
          slaBreachedRecycleAttempts++;
        }

        const { error: projectRecycleError } = await supabase.rpc("recycle_lead_atomic", {
          p_lead_id: lead.id,
          p_old_lead_history_id: activeHistory.id,
          p_new_employee_id: nextEmployeeId,
          // Global pointer untouched — this lead was never part of the
          // company-wide rotation to begin with. Same for the restricted
          // pointer -- a Project-Rule-group lead never goes through the
          // allowlist/round-robin branch at all.
          p_next_pointer_employee_id: pointerEmployeeId,
          p_next_restricted_pool_pointer_employee_id: restrictedPoolPointerEmployeeId,
          p_recycle_reason: slaStatus
        });

        if (projectRecycleError) {
          diagnostics.push({
            leadId: lead.id,
            action: "RECYCLE_FAILED",
            slaStatus,
            assignedEmployeeId: nextEmployeeId,
            error: projectRecycleError.message
          });
        } else {
          recycledCount++;
          recordRecycleGiven(recycleGivenThisSweep, nextEmployeeId);
          projectPointers[normalizedProject] = nextEmployeeId;

          const { error: projectPointerUpsertError } = await supabase
            .from("project_rule_pointers")
            .upsert({ project: normalizedProject, last_assigned_employee_id: nextEmployeeId });

          if (projectPointerUpsertError) {
            console.error("project_rule_pointers upsert failed:", projectPointerUpsertError.message);
          }

          diagnostics.push({
            leadId: lead.id,
            action: "RECYCLED",
            slaStatus,
            assignedEmployeeId: nextEmployeeId,
            scope: "PROJECT_RULE_GROUP"
          });
        }

        continue;

      }

      // Round robin: exclude the current owner so a non-responsive
      // employee doesn't just get the same lead back — and exclude
      // anyone Admin has permanently force-removed from this specific
      // lead (see forcedRemovalsByLead above).
      let eligibleEmployees = shiftActiveEmployees.filter(
        (employee) =>
          employee.id !== lead.current_owner_id &&
          !(forcedRemovalsByLead.get(lead.id)?.has(employee.id))
      );

      // A Team-Leader-assigned lead was that team's own resource, not
      // part of the company-wide round-robin rotation to begin with —
      // recycling it stays inside the current owner's team rather
      // than falling back to the system-wide pool. If the team has
      // nobody else eligible right now, this is skipped (retried next
      // sweep) rather than silently escaping team scope.
      const isTeamLeaderAssigned = activeHistory.assigned_by_type === "TEAM_LEADER";
      let scopedTeamId: string | null = null;

      if (isTeamLeaderAssigned) {
        scopedTeamId = teamIdByEmployeeId.get(lead.current_owner_id) ?? null;

        eligibleEmployees = scopedTeamId
          ? eligibleEmployees.filter((employee) => employee.team_id === scopedTeamId)
          : [];

        if (eligibleEmployees.length === 0) {
          diagnostics.push({
            leadId: lead.id,
            action: "SKIPPED",
            reason: "TEAM_SCOPED_NO_ELIGIBLE_EMPLOYEE",
            slaStatus,
            teamId: scopedTeamId
          });
          continue;
        }
      }

      // Previous owners left out too (lib/pickRecycleOwner.ts): round robin
      // runs on the pool without them first; only if nobody is left does
      // it fall back to the longest-ago previous owner. `result` is the
      // calculateLeadAssignment call that produced the pick.
      let result = { assignedEmployeeId: null, nextGlobalPointerEmployeeId: pointerEmployeeId, nextRestrictedPoolPointerEmployeeId: restrictedPoolPointerEmployeeId } as ReturnType<typeof calculateLeadAssignment>;
      const rrPick = pickRecycleOwnerCapped(
        eligibleEmployees.map((employee) => employee.id),
        previousOwnersByLead.get(lead.id),
        recycleGivenThisSweep,
        (poolIds) => {
          result = calculateLeadAssignment(
            lead.project,
            [], // Project Rules already ruled out for this lead above
            eligibleEmployees.filter((employee) => poolIds.includes(employee.id)),
            pointerEmployeeId,
            {},
            projectExclusions || [],
            employeeAllowlists || [],
            restrictedPoolPointerEmployeeId
          );
          return result.assignedEmployeeId;
        }
      );
      if (rrPick.usedFallback) prevOwnerFallbacks.push({ lead: lead.id.slice(0, 8), excluded: rrPick.excludedCount });

      if (rrPick.capped) {
        // Every receiver this lead may go to already got its share this sweep: it stays put, next sweep tries again.
        perOwnerCapSkipped++;
        diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "PER_OWNER_CAP_REACHED", slaStatus });
        continue;
      }

      if (!rrPick.employeeId || !result.assignedEmployeeId) {
        // Nobody eligible right now — leave it, retry next sweep.
        diagnostics.push({
          leadId: lead.id,
          action: "SKIPPED",
          reason: "NO_ELIGIBLE_EMPLOYEE",
          slaStatus,
          eligiblePoolSize: eligibleEmployees.length
        });
        continue;
      }

      if (CAPPED_RECYCLE_STATUSES.has(slaStatus)) {
        if (cappedRecycleAttempts >= BACKLOG_RECYCLE_CAP_PER_SWEEP) {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "BACKLOG_RECYCLE_CAP_REACHED", slaStatus });
          continue;
        }
        cappedRecycleAttempts++;
      }
      if (slaStatus === "SLA_BREACHED") {
        if (slaBreachedRecycleAttempts >= SLA_BREACHED_RECYCLE_CAP_PER_SWEEP) {
          diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: "SLA_BREACHED_CAP_REACHED", slaStatus });
          continue;
        }
        slaBreachedRecycleAttempts++;
      }

      const { error: recycleError } = await supabase.rpc("recycle_lead_atomic", {
        p_lead_id: lead.id,
        p_old_lead_history_id: activeHistory.id,
        p_new_employee_id: result.assignedEmployeeId,
        // Team-scoped recycles never advance the system-wide pointer
        // — that pointer tracks company-wide rotation, which this
        // lead was never part of (same "bypasses round-robin"
        // principle the manual-assign/reassign RPCs follow). Same for
        // the restricted pointer, same reasoning.
        p_next_pointer_employee_id: isTeamLeaderAssigned ? pointerEmployeeId : result.nextGlobalPointerEmployeeId,
        p_next_restricted_pool_pointer_employee_id: isTeamLeaderAssigned ? restrictedPoolPointerEmployeeId : result.nextRestrictedPoolPointerEmployeeId,
        p_recycle_reason: slaStatus
      });

      if (recycleError) {
        diagnostics.push({
          leadId: lead.id,
          action: "RECYCLE_FAILED",
          slaStatus,
          assignedEmployeeId: result.assignedEmployeeId,
          error: recycleError.message
        });
      } else {
        recycledCount++;
        recordRecycleGiven(recycleGivenThisSweep, result.assignedEmployeeId);
        if (!isTeamLeaderAssigned) {
          pointerEmployeeId = result.nextGlobalPointerEmployeeId;
          // Restricted-pool pointer (2026-09-25) — now written
          // atomically inside recycle_lead_atomic above, same as the
          // global pointer. Still updated in-memory here so a later
          // lead in this same sweep sees the current value.
          restrictedPoolPointerEmployeeId = result.nextRestrictedPoolPointerEmployeeId;
        }
        diagnostics.push({
          leadId: lead.id,
          action: "RECYCLED",
          slaStatus,
          assignedEmployeeId: result.assignedEmployeeId,
          scope: isTeamLeaderAssigned ? "TEAM" : "SYSTEM_WIDE"
        });
      }

    }

    // Recycle sibling guard (G1): one anomaly per sweep listing what it
    // did (enforce) or would have done (shadow).
    if (siblingGuardEvents.length > 0) {
      const failed = siblingGuardEvents.filter((e) => String(e.result ?? "").startsWith("failed"));
      const bothPositive = siblingGuardEvents.filter((e) => e.reason === "BOTH_POSITIVE").length;
      const reviewNote = bothPositive > 0 ? ` — ${bothPositive} with two positive copies held for Admin review` : "";
      await logAnomaly(supabase, {
        source: siblingGuardMode === "enforce" ? "recycle_sibling_guard" : "recycle_sibling_guard_shadow",
        severity: siblingGuardSummarySeverity(failed.length),
        message: siblingGuardMode === "enforce"
          ? `Sibling guard acted on ${siblingGuardEvents.length} lead(s) this sweep (${failed.length} failed)${reviewNote}`
          : `Sibling guard would have acted on ${siblingGuardEvents.length} lead(s) this sweep${reviewNote}`,
        context: { mode: siblingGuardMode, events: siblingGuardEvents.slice(0, 20) }
      });

      // Row-per-decision record (2026-10-28): the anomaly above merges by
      // the hour, lead_guard_events keeps every decision for Admin
      // (get_guard_events / positive_conflicts). Failure here never
      // affects the sweep.
      const { error: guardLogError } = await supabase.from("lead_guard_events").insert(
        siblingGuardEvents.map((e) => ({
          source: "recycle_sibling_guard",
          action: e.reason ? `${e.action}:${e.reason}` : String(e.action),
          lead_id: e.leadId,
          holder_lead_id8: e.holder,
          lead_owner_id: e.leadOwner ?? null,
          holder_owner_id: e.holderOwner ?? null,
          project: e.project ?? null,
          mode: siblingGuardMode,
          detail: e
        }))
      );
      if (guardLogError) {
        await logAnomaly(supabase, {
          source: "recycle_sibling_guard_log",
          severity: "warning",
          message: `Could not record ${siblingGuardEvents.length} guard decision(s): ${guardLogError.message}`,
          context: { mode: siblingGuardMode }
        });
      }
    }

    // Reminder hold (G5 fix) and restore hold: one lead_guard_events row per
    // lead per day per hold (the sweep runs every 15 minutes, the decision
    // rarely changes within a day). Failure here never affects the sweep.
    const recordHoldEvents = async (source: string, action: string, mode: string, events: Record<string, unknown>[]) => {
      if (events.length === 0) return;
      const ids = events.map((e) => e.leadId as string);
      const { data: recentHolds } = await supabase
        .from("lead_guard_events")
        .select("lead_id")
        .eq("source", source)
        .in("lead_id", ids)
        .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .limit(1000);
      const alreadyLogged = new Set((recentHolds || []).map((r: { lead_id: string }) => r.lead_id));
      const fresh = events.filter((e) => !alreadyLogged.has(e.leadId as string));
      if (fresh.length === 0) return;
      const { error: holdLogError } = await supabase.from("lead_guard_events").insert(
        fresh.map((e) => ({
          source,
          action,
          lead_id: e.leadId,
          lead_owner_id: e.leadOwner ?? null,
          project: e.project ?? null,
          mode,
          detail: e
        }))
      );
      if (holdLogError) {
        await logAnomaly(supabase, {
          source: `${source}_log`,
          severity: "warning",
          message: `Could not record ${fresh.length} ${source.replace("_", "-")} decision(s): ${holdLogError.message}`,
          context: { mode }
        });
      }
    };
    await recordHoldEvents("reminder_hold", "REMINDER_HOLD", holdMode, reminderHoldEvents);
    await recordHoldEvents("restore_hold", "RESTORE_HOLD", restoreMode, restoreHoldEvents);

    // Owner on leave: one lead_guard_events row per owner per day (not one per lead, an owner can hold hundreds),
    // lead_id empty. A record, not a warning or an error. Failure here never affects the sweep.
    const leaveEvents = ownerLeaveEvents(ownerLeaveSkips, leaveToday);
    if (leaveEvents.length > 0) {
      const { data: recentLeave } = await supabase
        .from("lead_guard_events")
        .select("lead_owner_id")
        .eq("source", "owner_leave")
        .in("lead_owner_id", leaveEvents.map((e) => e.leadOwner))
        .gte("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .limit(1000);
      const loggedOwners = new Set((recentLeave || []).map((r: { lead_owner_id: string }) => r.lead_owner_id));
      const freshLeave = leaveEvents.filter((e) => !loggedOwners.has(e.leadOwner));
      if (freshLeave.length > 0) {
        const { error: leaveLogError } = await supabase.from("lead_guard_events").insert(
          freshLeave.map((e) => ({ source: "owner_leave", action: "OWNER_ON_LEAVE", lead_id: null, lead_owner_id: e.leadOwner, mode: "enforce", detail: e }))
        );
        if (leaveLogError) console.error("recycle-stale-leads: owner leave log failed (non-fatal):", leaveLogError.message);
      }
    }

    // Junk circuit breaker tripped (2026-10-16): one critical anomaly per
    // sweep; the skipped leads are listed in diagnostics.
    if (junkBreakerSkipped > 0) {
      await logAnomaly(supabase, {
        source: "recycle_auto_junk_breaker",
        severity: "error",
        message: `Auto-junk stopped after ${junkedCount} leads this sweep; ${junkBreakerSkipped} more were left as they are`,
        context: { junkedCount, skipped: junkBreakerSkipped, cap: settings.max_auto_junk_per_sweep ?? DEFAULT_MAX_AUTO_JUNK_PER_SWEEP }
      });
    }

    // Previous-owner fallback (2026-10-09): every eligible person had
    // already owned the lead, so it went to the longest-ago owner. One
    // anomaly row per sweep, not per lead.
    if (prevOwnerFallbacks.length > 0) {
      await logAnomaly(supabase, {
        source: "recycle_prev_owner_fallback",
        severity: prevOwnerFallbackSeverity(),
        message: `${prevOwnerFallbacks.length} recycled lead(s) went back to a previous owner (nobody new was eligible)`,
        context: { leads: prevOwnerFallbacks.slice(0, 20) }
      });
    }

    // Silent-failure guard (2026-10-03) — RECYCLE_FAILED/JUNK_FAILED
    // used to live only in this response body, which pg_net drops
    // after its 5s timeout, so a constraint violation failed every
    // follow-up recycle for ~2 months unseen. One anomaly row per sweep
    // (not per lead), visible at /admin/system-health.
    const failures = diagnostics.filter((d) => d.action === "RECYCLE_FAILED" || d.action === "JUNK_FAILED");

    if (failures.length > 0) {
      await logAnomaly(supabase, {
        source: "recycle-stale-leads",
        severity: "error",
        message: `${failures.length} recycle/junk RPC call(s) failed this sweep`,
        context: { failures: failures.slice(0, 20) }
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        recycledCount,
        cappedRecycleAttempts,
        returnGrace: returnGraceIds.size,
        onLeaveReceiversExcluded,
        perOwnerCap: { cap: RECYCLE_PER_OWNER_CAP_PER_SWEEP, skipped: perOwnerCapSkipped, given: Object.fromEntries(recycleGivenThisSweep) },
        withinRecycleHours,
        junkedCount,
        junkBreakerSkipped,
        junkRefused,
        junkRefusedSkipped,
        siblingGuard: { mode: siblingGuardMode, events: siblingGuardEvents.length },
        warnedCount,
        totalChecked: usePicked ? picked.total : (leads || []).length,
        ...(readsMode === "off" ? {} : { reads: { mode: readsMode, ...(readsSummary ?? {}) } }),
        ...(candidatesMode === "off" ? {} : { candidates: { mode: candidatesMode, used: usePicked, sent: picked.leads.length, ...(candidatesSummary ?? {}) } }),
        diagnostics
      }),
      { headers: { "Content-Type": "application/json" } }
    );

  } catch (err) {

    console.error("recycle-stale-leads: unhandled error:", err.message, err.stack);

    return new Response(
      JSON.stringify({ success: false, error: err.message }),
      { headers: { "Content-Type": "application/json" }, status: 500 }
    );

  }
}, { heartbeat: true }));

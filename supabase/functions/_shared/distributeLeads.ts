// @ts-nocheck

import { calculateLeadAssignment } from "../../../lib/calculateLeadAssignment.ts";
import { fairReadFromIso, importFairMode, pickFairEmployee, tallyFreshLeads } from "../../../lib/importFairAssignment.ts";
import { fetchAllRows } from "../../../lib/fetchAllRows.ts";
import { logAnomaly } from "../../../lib/logAnomaly.ts";

// Import fair order (2026-12-17): how long the one "fresh leads, last 7 IST days" read may take before the import falls back
// to the old round robin (the import itself never waits longer than this for it, and never fails because of it).
export const IMPORT_FAIR_COUNT_TIMEOUT_MS = 3000;

// Shared by import-leads-csv and retry-lead-distribution — one
// implementation of "given a settings/rules/eligible-employees
// snapshot, distribute this list of unassigned leads," so the two
// callers can never drift on how this actually works. Same
// fetch-once-then-loop-with-an-in-memory-pointer shape recycle-stale-
// leads already established — now threading TWO pointers through the
// loop (the company-wide one, and an in-memory map of per-project
// pointers for multi-employee project rules), not just one.

export async function fetchDistributionInputs(supabase) {

  const { data: settings, error: settingsError } = await supabase
    .from("lead_engine_settings")
    .select("*")
    .eq("id", 1)
    .single();

  if (settingsError || !settings) {
    return { error: "lead_engine_settings row not found" };
  }

  // employees(is_active) joined so calculateLeadAssignment's
  // multi-employee Project Rule branch can skip a deactivated
  // member's turn in rotation without a second round-trip.
  const { data: projectRulesRaw } = await supabase
    .from("project_assignment_rules")
    .select("project, assigned_employee_id, employees(is_active)")
    .order("id", { ascending: true });

  const projectRules = (projectRulesRaw || []).map((row) => ({
    project: row.project,
    assigned_employee_id: row.assigned_employee_id,
    employee_is_active: row.employees?.is_active ?? false
  }));

  const { data: projectPointerRows } = await supabase
    .from("project_rule_pointers")
    .select("project, last_assigned_employee_id");

  const projectPointers = {};
  (projectPointerRows || []).forEach((row) => {
    projectPointers[row.project] = row.last_assigned_employee_id;
  });

  // "This employee should never get round-robin leads for this
  // project" — the opposite of project_assignment_rules, only ever
  // consulted by calculateLeadAssignment when NO include-rule matches
  // the project (see that function's own comment for why).
  const { data: projectExclusions } = await supabase
    .from("project_exclusion_rules")
    .select("project, excluded_employee_id");

  // Employee-Project-Allowlist (2026-09-24) — a RESTRICTION, not a
  // RESERVATION. See lib/calculateLeadAssignment.ts's own comment on
  // EmployeeProjectAllowlistRule for the full rule.
  const { data: employeeAllowlists } = await supabase
    .from("employee_project_allowlist")
    .select("employee_id, project");

  const today = new Date().toISOString().split("T")[0];

  const { data: todaysAttendance } = await supabase
    .from("attendance")
    .select("employee_id")
    .eq("date", today)
    .is("shift_end_at", null);

  const shiftStartedEmployeeIds = new Set((todaysAttendance || []).map((row) => row.employee_id));

  const { data: allEligibleEmployees } = await supabase
    .from("employees")
    .select("id")
    .eq("is_active", true)
    .eq("rr_eligible", true)
    .order("id", { ascending: true });

  const eligibleEmployees = (allEligibleEmployees || []).filter((e) =>
    shiftStartedEmployeeIds.has(e.id)
  );

  return {
    settings,
    projectRules,
    eligibleEmployees,
    projectPointers,
    projectExclusions: projectExclusions || [],
    employeeAllowlists: employeeAllowlists || []
  };
}

// Import fair order (2026-12-17, v2): decides the mode for ONE CSV import and reads the pool's fresh CSV-import LEAD
// assignments of the last FAIR_LAST_LOOKBACK_DAYS IST days in one read: today's count (remainder order) + the last time
// (tie-break). About 25 rows a day; fetchAllRows pages only past 1000 rows. Kill switch, no deploy needed:
// lead_engine_settings.import_fair_mode if that column exists, else the Edge Function secret IMPORT_FAIR_MODE;
// missing/unknown = "off" (the old round robin, unchanged). Any error, timeout or bad answer -> "off" for this import
// plus one anomaly row, so the import always completes the old way.
export async function prepareImportFairness(supabase, settings, poolEmployeeIds, nowMs = Date.now()) {
  let envValue = null;
  try {
    envValue = typeof Deno !== "undefined" ? Deno.env.get("IMPORT_FAIR_MODE") : null;
  } catch (_) {
    envValue = null;
  }
  const mode = importFairMode(settings?.import_fair_mode, envValue);
  if (mode === "off") return { mode: "off" };
  const ids = Array.from(new Set((poolEmployeeIds || []).filter(Boolean)));
  if (ids.length === 0) return { mode, tallies: new Map() };
  const fallback = async (reason) => {
    await logAnomaly(supabase, {
      source: "import_fair_fallback",
      severity: "warning",
      message: `Import fair order fell back to the old round robin: ${reason}`,
      context: { mode, poolSize: ids.length },
      layer: "EDGE"
    });
    return { mode: "off", fallback: reason };
  };
  try {
    const ctrl = new AbortController();
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        ctrl.abort();
        resolve({ data: null, error: { message: `count read timed out after ${IMPORT_FAIR_COUNT_TIMEOUT_MS} ms` } });
      }, IMPORT_FAIR_COUNT_TIMEOUT_MS);
    });
    const read = fetchAllRows(
      () =>
        supabase
          .from("lead_history")
          .select("employee_id, assigned_at, leads!inner(lead_type, csv_import_batch_id)")
          .eq("assigned_by_type", "SYSTEM")
          .is("recycle_reason", null)
          .gte("assigned_at", fairReadFromIso(nowMs))
          .in("employee_id", ids)
          .eq("leads.lead_type", "LEAD")
          .not("leads.csv_import_batch_id", "is", null)
          .order("id")
          .abortSignal(ctrl.signal),
      { verifyCount: false }
    );
    const answer = await Promise.race([read, timeout]);
    clearTimeout(timer);
    if (!answer || answer.error) return await fallback(answer?.error?.message || "no answer");
    if (!Array.isArray(answer.data)) return await fallback("count read returned no rows array");
    return { mode, tallies: tallyFreshLeads(answer.data, nowMs) };
  } catch (err) {
    return await fallback(String(err?.message || err));
  }
}

// Every employee the round robin could give THIS lead to (after project exclusions / allowlists), worked out with
// calculateLeadAssignment itself (pointer set to each pool member in turn), so no filtering rule is copied here.
function roundRobinCandidates(lead, projectRules, pool, projectPointers, projectExclusions, employeeAllowlists) {
  const ids = new Set();
  for (const e of pool) {
    const r = calculateLeadAssignment(lead.project, projectRules || [], pool, e.id, { ...(projectPointers || {}) }, projectExclusions, employeeAllowlists, e.id);
    if (r.reason === "ROUND_ROBIN" && r.assignedEmployeeId) ids.add(r.assignedEmployeeId);
  }
  return Array.from(ids);
}

// Callers own fetching the leads list and writing back whatever
// batch/summary counters they track — this function only runs the
// assign loop itself and returns what happened.
//
// excludedEmployeeIds (optional, defaults to none) — a one-time,
// this-call-only exclusion from the ROUND-ROBIN pool, e.g. CSV
// Import's "Exclude from this distribution" picker. It is NOT a
// standing pause (that's a separate, not-yet-built feature) and is
// never persisted here — it only narrows the `eligibleEmployees` list
// passed into calculateLeadAssignment for the duration of this one
// loop. Deliberately does NOT touch Project Rules (fixed-employee-
// per-project) assignments: calculateLeadAssignment's PROJECT_RULE
// branch never consults eligibleEmployees at all, so an excluded
// employee who is also a project's fixed employee still receives that
// project's leads — same as how rr_eligible/shift-status already
// never affects a project rule today. Pointer continuity needs no
// special handling either: nextGlobalPointerEmployeeId is only ever
// drawn from the (already-filtered) pool, so lead_engine_settings
// ends this batch pointing at a non-excluded employee, and the next
// unrelated call (which won't pass excludedEmployeeIds) resumes fair
// rotation across everyone automatically.
// fair (2026-12-17, optional): the result of prepareImportFairness. null / "off" = exactly the old loop below.
export async function distributeLeadsBatch(supabase, leadsToDistribute, settings, projectRules, eligibleEmployees, projectPointers, excludedEmployeeIds = [], projectExclusions = [], employeeAllowlists = [], fair = null) {

  const pool = excludedEmployeeIds && excludedEmployeeIds.length > 0
    ? eligibleEmployees.filter((e) => !excludedEmployeeIds.includes(e.id))
    : eligibleEmployees;

  let pointerEmployeeId = settings.round_robin_pointer_employee_id;
  // Restricted-pool pointer-skip fix (2026-09-25) — see
  // lib/calculateLeadAssignment.ts's own comment on
  // nextRestrictedPoolPointerEmployeeId. Threaded through this loop the
  // same in-memory-then-persist way pointerEmployeeId already is.
  let restrictedPoolPointerEmployeeId = settings.restricted_pool_pointer_employee_id;
  const workingProjectPointers = { ...(projectPointers || {}) };
  const distributionSummary = {};
  let assignedCount = 0;
  const diagnostics = [];
  // Import fair order: only ROUND_ROBIN leads; project-rule leads and the pointers' own logic are unchanged.
  const fairMode = fair && (fair.mode === "on" || fair.mode === "shadow") && fair.tallies instanceof Map ? fair.mode : "off";
  const fairBatch = new Map();
  const fairSummary = {};
  const fairIntended = new Map();
  let fairStopped = null;

  for (const lead of leadsToDistribute) {

    const result = calculateLeadAssignment(
      lead.project,
      projectRules || [],
      pool,
      pointerEmployeeId,
      workingProjectPointers,
      projectExclusions,
      employeeAllowlists,
      restrictedPoolPointerEmployeeId
    );

    if (!result.assignedEmployeeId) {
      diagnostics.push({ leadId: lead.id, action: "SKIPPED", reason: result.reason });
      continue;
    }

    let assignTo = result.assignedEmployeeId;
    let nextGlobal = result.nextGlobalPointerEmployeeId;
    let nextRestricted = result.nextRestrictedPoolPointerEmployeeId;
    let fairPick = null;
    if (fairMode !== "off" && !fairStopped && result.reason === "ROUND_ROBIN") {
      try {
        fairPick = pickFairEmployee(roundRobinCandidates(lead, projectRules, pool, workingProjectPointers, projectExclusions, employeeAllowlists), fairBatch, fair.tallies);
        if (!fairPick) throw new Error("no candidate for a round-robin lead");
      } catch (err) {
        // Stop using the new rule for the rest of this import; this lead and the rest go the old way.
        fairStopped = String(err?.message || err);
        fairPick = null;
      }
      if (fairPick && fairMode === "shadow") {
        fairBatch.set(fairPick, (fairBatch.get(fairPick) || 0) + 1);
        fairSummary[fairPick] = (fairSummary[fairPick] || 0) + 1;
      }
      if (fairPick && fairMode === "on") {
        // Fresh leads leave both pointers exactly where they are (same pass-through PROJECT_RULE already uses).
        assignTo = fairPick;
        nextGlobal = pointerEmployeeId;
        nextRestricted = restrictedPoolPointerEmployeeId;
      }
    }

    // sla_deadline is computed inside assign_lead_atomic now
    // (working-hours-aware, via compute_working_hours_sla_deadline)
    // — this function no longer touches it, same reasoning as
    // assign-lead/index.ts.
    const { error: assignError } = await supabase.rpc("assign_lead_atomic", {
      p_lead_id: lead.id,
      p_employee_id: assignTo,
      p_next_pointer_employee_id: nextGlobal,
      p_next_restricted_pool_pointer_employee_id: nextRestricted
    });

    if (assignError) {
      diagnostics.push({ leadId: lead.id, action: "ASSIGN_FAILED", error: assignError.message });
      continue;
    }

    assignedCount++;
    if (fairMode === "on" && fairPick && assignTo === fairPick) {
      fairBatch.set(fairPick, (fairBatch.get(fairPick) || 0) + 1);
      fairIntended.set(lead.id, fairPick);
    }
    pointerEmployeeId = nextGlobal;
    // Restricted-pool pointer (2026-09-25) — now written atomically
    // INSIDE assign_lead_atomic above, same as the global pointer.
    // Still updated in-memory here (not persisted separately) so the
    // next lead in this same batch loop sees the current value.
    restrictedPoolPointerEmployeeId = nextRestricted;
    distributionSummary[assignTo] =
      (distributionSummary[assignTo] || 0) + 1;

    if (result.nextProjectPointer) {
      // Updated in-memory FIRST so the next lead in this same loop
      // (if it hits the same project rule) sees the rotation — then
      // persisted. A failed persist here doesn't fail the lead's own
      // assignment (already committed via assign_lead_atomic above);
      // worst case, the next multi-employee-project-rule lead in a
      // FUTURE batch repeats an employee instead of rotating.
      workingProjectPointers[result.nextProjectPointer.project] = result.nextProjectPointer.employeeId;

      const { error: projectPointerError } = await supabase
        .from("project_rule_pointers")
        .upsert({
          project: result.nextProjectPointer.project,
          last_assigned_employee_id: result.nextProjectPointer.employeeId
        });

      if (projectPointerError) {
        console.error("project_rule_pointers upsert failed:", projectPointerError.message);
      }
    }

  }

  // Import fair order, "on": the DB sibling guard refuses an assignment by returning normally (the lead stays unassigned),
  // so the loop above cannot see it. One bounded read of the fair-assigned leads puts the real owners back into the
  // count/summary. Mode off/shadow: nothing here runs and the return value is exactly the old one.
  let fairRefused = 0;
  if (fairMode === "on" && fairIntended.size > 0) {
    try {
      const ids = Array.from(fairIntended.keys());
      const { data: owners, error: ownersError } = await supabase.from("leads").select("id, current_owner_id").in("id", ids).limit(ids.length);
      if (!ownersError && Array.isArray(owners)) {
        for (const row of owners) {
          const meant = fairIntended.get(row.id);
          if (meant && row.current_owner_id !== meant) {
            fairRefused++;
            assignedCount--;
            distributionSummary[meant] = (distributionSummary[meant] || 0) - 1;
            if (distributionSummary[meant] <= 0) delete distributionSummary[meant];
            diagnostics.push({ leadId: row.id, action: "REFUSED_BY_GUARD" });
          }
        }
      }
    } catch (_) {
      // the summary stays as counted; the month counts are read fresh from lead_history next time anyway
    }
  }
  if (fairMode !== "off") {
    await logAnomaly(supabase, {
      source: fairMode === "on" ? "import_fair_on" : "import_fair_shadow",
      severity: fairStopped ? "warning" : "info",
      message: fairMode === "shadow"
        ? `Import fair order (shadow): ${leadsToDistribute.length} lead(s); the new rule would give ${JSON.stringify(fairSummary)}, the old rule gave ${JSON.stringify(distributionSummary)}`
        : `Import fair order (${fairMode}): ${assignedCount} assigned${fairRefused ? `, ${fairRefused} refused by the sibling guard` : ""}${fairStopped ? `; stopped early: ${fairStopped}` : ""}`,
      context: { mode: fairMode, leads: leadsToDistribute.length, poolSize: pool.length, oldOrActual: distributionSummary, fair: fairSummary, refused: fairRefused, stopped: fairStopped, fallback: fair?.fallback ?? null },
      layer: "EDGE"
    });
  }

  // Previously computed but never printed anywhere — only reached
  // whoever called this function via the HTTP response body, not
  // Runtime Logs. Logging it here (rather than making every caller
  // remember to) benefits both import-leads-csv and
  // retry-lead-distribution for free.
  console.log("distributeLeadsBatch: done", {
    leadCount: leadsToDistribute.length,
    assignedCount,
    distributionSummary,
    diagnostics
  });

  return { assignedCount, distributionSummary, diagnostics };
}

// Data-type distribution — Admin has manually picked one or more
// specific employees at CSV-import time (import-leads-csv's DATA
// branch). Deliberately bypasses round robin AND Project Rules
// entirely (this is an explicit Admin override, same "authoritative
// choice" precedent Project Rules themselves already established),
// and bypasses is_active/rr_eligible/shift-started too — Admin's pick
// is trusted regardless of current eligibility, per the approved
// design. No SLA (assign_lead_atomic keeps sla_deadline null for
// lead_type='DATA' internally — Data leads recycle on attempt-count,
// not time, see calculateSLAStatus) and always
// attributed to the calling Admin (assigned_by_type='ADMIN'), so the
// audit trail correctly shows this was a deliberate manual pick, not
// a system decision.
//
// No fairness-pointer is persisted across separate imports — each
// call just rotates evenly through manualEmployeeIds for the rows in
// THIS batch (lead[i] -> manualEmployeeIds[i % length]), starting
// fresh at index 0 every time. Data's distribution has no stated
// cross-import fairness requirement (unlike the company-wide/project-
// rule pointers, which explicitly do), so no extra pointer table is
// needed for it.
//
// currentPointerEmployeeId must be the caller's CURRENT (unchanged)
// lead_engine_settings.round_robin_pointer_employee_id — passed
// straight through to assign_lead_atomic on every call so the
// company-wide pointer is left exactly where it was. This lead was
// never part of that rotation to begin with, same "pass through
// unchanged" rule PROJECT_RULE assignments already follow.
// currentRestrictedPointerEmployeeId (2026-09-25) is the exact same
// pass-through, just for restricted_pool_pointer_employee_id.
export async function distributeDataLeadsManually(supabase, leadsToDistribute, manualEmployeeIds, adminEmployeeId, currentPointerEmployeeId, currentRestrictedPointerEmployeeId) {

  const distributionSummary = {};
  let assignedCount = 0;
  const diagnostics = [];

  for (let i = 0; i < leadsToDistribute.length; i++) {

    const lead = leadsToDistribute[i];
    const employeeId = manualEmployeeIds[i % manualEmployeeIds.length];

    const { error: assignError } = await supabase.rpc("assign_lead_atomic", {
      p_lead_id: lead.id,
      p_employee_id: employeeId,
      p_next_pointer_employee_id: currentPointerEmployeeId,
      p_next_restricted_pool_pointer_employee_id: currentRestrictedPointerEmployeeId,
      p_assigned_by_type: "ADMIN",
      p_assigned_by_employee_id: adminEmployeeId
    });

    if (assignError) {
      diagnostics.push({ leadId: lead.id, action: "ASSIGN_FAILED", error: assignError.message });
      continue;
    }

    assignedCount++;
    distributionSummary[employeeId] = (distributionSummary[employeeId] || 0) + 1;

  }

  return { assignedCount, distributionSummary, diagnostics };
}

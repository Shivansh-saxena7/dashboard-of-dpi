"use client";
// The active sales people for the "No leads in this range" note on the Performance report (2026-12-18).
// One small read per page open (about 20 short rows, five columns, never more than 200), not per range change: who has
// leads comes from the report answer the page already has. Failed read = no note, reported once; the report is unaffected.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { reportClientError } from "@/lib/reportClientError";
import type { TeamEmployee } from "@/lib/adminHome";

export function useSalesPeople(): TeamEmployee[] | null {
  const [people, setPeople] = useState<TeamEmployee[] | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.from("employees").select("id, name, is_active, role, department")
        .eq("is_active", true).in("role", ["employee", "team_leader"]).or("department.is.null,department.eq.sales").order("name").limit(200);
      if (!alive) return;
      if (error) reportClientError("perf-report:sales-people", error.message, "warning");
      else setPeople((data ?? []) as TeamEmployee[]);
    })();
    return () => {
      alive = false;
    };
  }, []);
  return people;
}

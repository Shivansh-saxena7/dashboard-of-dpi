// @ts-nocheck

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createMonitoredClient, withMonitoring } from "../_shared/monitoring.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { resolveCallingEmployeeId } from "../_shared/auth.ts";

// 2026-12-19: needs a logged-in caller, like start-shift / end-shift (no login = 401). An employee can mark only
// their own row, Admin / Super Admin any row (403 otherwise). Only caller: components/EmployeeDetails.tsx.
const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

serve(withMonitoring("update-tracking-status", async (req) => {

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {

    const supabase = createMonitoredClient("update-tracking-status");

    // Before the body is read, so a call without a login never reaches anything else.
    const auth = await resolveCallingEmployeeId(req, supabase, corsHeaders);
    if (auth.errorResponse) return auth.errorResponse;

    const { id, platform } = await req.json();

    const { data: row, error } = await supabase
      .from("tracking")
      .select("*")
      .eq("id", id)
      .single();

    if (error || !row) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Tracking row not found"
        }),
        {
          headers: jsonHeaders,
          status: 404
        }
      );
    }

    if (row.employee_id !== auth.employeeId) {
      const { data: caller } = await supabase.from("employees").select("role").eq("id", auth.employeeId).single();
      if (caller?.role !== "admin" && caller?.role !== "super_admin") {
        return new Response(
          JSON.stringify({ success: false, message: "You can only update your own posts" }),
          { status: 403, headers: jsonHeaders }
        );
      }
    }

    const updateData: any = {};

    if (platform === "ig") {
      updateData.ig_done = true;
      updateData["IG Like"] = "YES";
    }

    if (platform === "fb") {
      updateData.fb_done = true;
      updateData["FB Like"] = "YES";
    }

    await supabase
      .from("tracking")
      .update(updateData)
      .eq("id", id);

    const { data: latest } = await supabase
      .from("tracking")
      .select("*")
      .eq("id", id)
      .single();

    if (latest.ig_done && latest.fb_done) {

      await supabase
        .from("tracking")
        .update({
          done: true,
          permanent_missed: false
        })
        .eq("id", id);

    }

    return new Response(
      JSON.stringify({
        success: true
      }),
      {
        headers: jsonHeaders
      }
    );

  } catch (err) {

    return new Response(
      JSON.stringify({
        success: false,
        error: err.message
      }),
      {
        headers: jsonHeaders,
        status: 500
      }
    );

  }
}));

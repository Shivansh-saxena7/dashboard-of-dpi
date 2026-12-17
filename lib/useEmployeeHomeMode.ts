"use client";
// Employee Home Phase 1 (2026-11-18): is the new Home on for this employee? Never delays the old Home.
//   * The old Home renders at once; this answers false until the setting is known.
//   * lead_engine_settings is read in the background, at most once per 30 minutes per browser tab (sessionStorage), with
//     a 2 s timeout. A missing column, an unknown value, an error or a timeout all mean off; only a real answer is
//     remembered, so a slow or failed read is tried again on the next visit.
//   * Remembered "on" shows the new Home straight away on the next visit. Turning the flag off reaches every open tab
//     within 30 minutes, and at once on a new tab or app start.
//   * 2026-12-14 (user-approved, no old-Home flash): the last real answer is also kept per employee in localStorage. A
//     fresh app open shows that Home in its first frame, still reads the flag in the background, and follows the new
//     answer. Nothing stored, or storage blocked = as before.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { homeModeAllows } from "@/lib/employeeHome";

const KEY = "employee-home-mode:v1:";
export const HOME_MODE_REMEMBER_MS = 30 * 60 * 1000;
export const HOME_MODE_TIMEOUT_MS = 2000;

// E5: other screens (ResumeCallStrip) read only this remembered answer - never a database read of their own.
export function rememberedHomeMode(employeeId: string | null | undefined): boolean {
  return employeeId ? readRemembered(employeeId) === true : false;
}

// This tab's answer if it is fresh; otherwise the last answer on this device (a fresh app open).
function readRemembered(employeeId: string): boolean | null {
  return readTab(employeeId) ?? readDevice(employeeId);
}

function readDevice(employeeId: string): boolean | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY + employeeId) || "null") as { on?: unknown } | null;
    return typeof saved?.on === "boolean" ? saved.on : null;
  } catch {
    return null;
  }
}

function readTab(employeeId: string): boolean | null {
  try {
    const raw = sessionStorage.getItem(KEY + employeeId);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { on?: unknown; at?: unknown };
    if (typeof saved.on !== "boolean" || typeof saved.at !== "number") return null;
    return Date.now() - saved.at < HOME_MODE_REMEMBER_MS ? saved.on : null;
  } catch {
    return null;
  }
}

function remember(employeeId: string, on: boolean) {
  try {
    sessionStorage.setItem(KEY + employeeId, JSON.stringify({ on, at: Date.now() }));
  } catch {
    // ignore: a private window simply asks again next time
  }
  try {
    localStorage.setItem(KEY + employeeId, JSON.stringify({ on }));
  } catch {
    // ignore: the next app open starts as before
  }
}

export function useEmployeeHomeMode(employeeId: string | null | undefined): boolean {
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!employeeId) return;
    const saved = readTab(employeeId);
    if (saved !== null) {
      setOn(saved);
      return;
    }
    // Late answer: ignored when nothing was remembered (the old Home stays, as before), but followed when a remembered
    // answer is on screen, so a changed flag still arrives on a slow network.
    const device = readDevice(employeeId);
    const fromDevice = device !== null;
    if (device !== null) setOn(device); // so a different answer below always re-renders
    let done = false;
    const timer = setTimeout(() => {
      if (!fromDevice) done = true;
    }, HOME_MODE_TIMEOUT_MS);
    Promise.resolve(supabase.from("lead_engine_settings").select("*").eq("id", 1).maybeSingle()).then(
      ({ data, error }) => {
        if (done) return;
        clearTimeout(timer);
        done = true;
        if (error) return;
        const allowed = homeModeAllows(data as Record<string, unknown> | null, employeeId);
        remember(employeeId, allowed);
        setOn(allowed);
      },
      () => {
        clearTimeout(timer);
        done = true;
      }
    );
    return () => {
      clearTimeout(timer);
      done = true;
    };
  }, [employeeId]);

  // A remembered answer is used in this same render (the Home only renders after the login check, in the browser), so
  // a remembered "on" never mounts the old social card first.
  const remembered = employeeId ? readRemembered(employeeId) : null;
  return remembered ?? on;
}

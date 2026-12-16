"use client";
// Admin Home A1 (2026-11-19): is the new Admin Home on for this admin? Never delays the old dashboard.
//   * The old dashboard renders at once; this answers off until the setting is known.
//   * The session (local, no network) gives the user; employees + lead_engine_settings are read in the background,
//     once per 30 minutes per tab (sessionStorage), with a 2 s timeout. Missing column, unknown value, error or timeout
//     = off; only a real answer is remembered, so a failed read is tried again next time.
//   * A remembered "on" shows the new Home straight away (same render) on the next visit.
//   * 2026-12-14 (user-approved, no old-Home flash): the last real answer is also kept in localStorage, so a fresh app
//     open shows the right Home in its first frame; the flag is still read in the background and followed. A remembered
//     answer counts only for the login it was saved for (uid). Nothing stored, or storage blocked = as before.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { adminHomeModeAllows } from "@/lib/adminHome";

const KEY = "admin-home-mode:v1";
export const ADMIN_MODE_REMEMBER_MS = 30 * 60 * 1000;
export const ADMIN_MODE_TIMEOUT_MS = 2000;

interface Remembered {
  on: boolean;
  employeeId: string | null;
}

// Who is logged in, without waiting: only the user id from the session supabase-js keeps in localStorage (its default
// key). The database still checks the login on every read; this only decides whose remembered answer may be used.
function loggedInUid(): string | null {
  try {
    const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];
    const session = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || "null") as { user?: { id?: unknown } } | null;
    return typeof session?.user?.id === "string" ? session.user.id : null;
  } catch {
    return null;
  }
}

function parseRemembered(raw: string | null, maxAgeMs: number): Remembered | null {
  if (!raw) return null;
  const saved = JSON.parse(raw) as { on?: unknown; at?: unknown; employeeId?: unknown; uid?: unknown };
  if (typeof saved.on !== "boolean" || typeof saved.at !== "number") return null;
  if (Date.now() - saved.at >= maxAgeMs) return null;
  if (typeof saved.uid !== "string" || saved.uid !== loggedInUid()) return null;
  return { on: saved.on, employeeId: typeof saved.employeeId === "string" ? saved.employeeId : null };
}

function readTab(): Remembered | null {
  try {
    return parseRemembered(sessionStorage.getItem(KEY), ADMIN_MODE_REMEMBER_MS);
  } catch {
    return null;
  }
}

function readDevice(): Remembered | null {
  try {
    return parseRemembered(localStorage.getItem(KEY), Infinity);
  } catch {
    return null;
  }
}

function remember(value: Remembered, uid: string) {
  const raw = JSON.stringify({ ...value, uid, at: Date.now() });
  try {
    sessionStorage.setItem(KEY, raw);
  } catch {
    // a private window simply asks again next time
  }
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // the next app open starts as before
  }
}

export function useAdminHomeMode(): Remembered {
  const [state, setState] = useState<Remembered>({ on: false, employeeId: null });

  useEffect(() => {
    if (readTab()) return;
    // Late answer: ignored when nothing was remembered (as before), followed when a remembered answer is on screen.
    const fromDevice = readDevice() !== null;
    let done = false;
    const timer = setTimeout(() => {
      if (!fromDevice) done = true;
    }, ADMIN_MODE_TIMEOUT_MS);
    (async () => {
      try {
        const { data: session } = await supabase.auth.getSession();
        const uid = session.session?.user?.id;
        if (!uid) return;
        const [emp, settings] = await Promise.all([
          supabase.from("employees").select("id, role").eq("auth_user_id", uid).maybeSingle(),
          supabase.from("lead_engine_settings").select("*").eq("id", 1).maybeSingle()
        ]);
        if (done || emp.error || settings.error) return;
        const role = (emp.data as { role?: string } | null)?.role;
        const employeeId = (emp.data as { id?: string } | null)?.id ?? null;
        const on = (role === "admin" || role === "super_admin") && adminHomeModeAllows(settings.data as Record<string, unknown> | null, employeeId);
        remember({ on, employeeId }, uid);
        setState({ on, employeeId });
      } catch {
        // off
      } finally {
        clearTimeout(timer);
        done = true;
      }
    })();
    return () => {
      clearTimeout(timer);
      done = true;
    };
  }, []);

  // A remembered answer is used in this same render, so a remembered "on" never shows the old dashboard first.
  return readTab() ?? readDevice() ?? state;
}

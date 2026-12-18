// The logged-in employee for the Header (2026-12-18): id, department and role, asked once and shared. The Header used
// to ask the login server and the employees table in five places, again on every page and every few minutes.
// The login comes from the session on the phone (no request); the database still checks it on every read (RLS).
// Remembered for 5 minutes and only for the same login, so signing in as someone else never shows the previous person.
import { supabase } from "@/lib/supabase";

export const HEADER_ME_REMEMBER_MS = 5 * 60 * 1000;

export interface HeaderMe {
  id: string;
  department: string | null;
  role: string | undefined;
}

let saved: { uid: string; me: HeaderMe; at: number } | null = null;
let pending: { uid: string; read: Promise<HeaderMe | null> } | null = null;

export async function loadMe(): Promise<HeaderMe | null> {
  const {
    data: { session }
  } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  // No login (signed out, expired): nothing to load, and no employees?auth_user_id=eq.undefined query.
  if (!uid) return null;
  if (saved && saved.uid === uid && Date.now() - saved.at < HEADER_ME_REMEMBER_MS) return saved.me;
  if (pending && pending.uid === uid) return pending.read;

  const read = (async (): Promise<HeaderMe | null> => {
    try {
      const { data } = await supabase.from("employees").select("id, department, role").eq("auth_user_id", uid).single();
      if (!data) return null;
      const me = data as HeaderMe;
      saved = { uid, me, at: Date.now() };
      return me;
    } catch {
      return null;
    } finally {
      if (pending?.uid === uid) pending = null;
    }
  })();
  pending = { uid, read };
  return read;
}

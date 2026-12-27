// Egress Cut 4 (2026-12-27): a logout drops the lists kept in memory (lib/listPatch.ts keepList).
import { supabase } from "@/lib/supabase";
import { clearKeptLists } from "@/lib/listPatch";

let listening = false;
export function clearKeptListsOnSignOut(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") clearKeptLists();
  });
}

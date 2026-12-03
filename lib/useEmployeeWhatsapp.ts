"use client";
// Employees' WhatsApp numbers for the Admin pages (2026-12-03): one admin-only read (get_admin_employee_whatsapp) when
// the page opens, and saves through set_admin_employee_whatsapp. Nothing is polled. When the functions are not in the
// database yet (or refuse), state is "off" and the UI says so instead of offering a button that cannot work.
// Numbers are never logged.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export const WHATSAPP_TIMEOUT_MS = 8000;
export type WaState = "loading" | "ok" | "off";

export function useEmployeeWhatsapp() {
  const [numbers, setNumbers] = useState<Map<string, string>>(new Map());
  const [state, setState] = useState<WaState>("loading");

  const load = useCallback(async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), WHATSAPP_TIMEOUT_MS);
    try {
      const { data, error } = await supabase.rpc("get_admin_employee_whatsapp").abortSignal(ctrl.signal);
      if (error || !Array.isArray(data)) {
        setState("off");
        return;
      }
      setNumbers(new Map((data as { employee_id: string; whatsapp_number: string }[]).map((r) => [r.employee_id, r.whatsapp_number])));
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

  // items: [{ employee_id, number }] with number already normalised ("91XXXXXXXXXX") or "" to remove.
  const save = useCallback(async (items: { employee_id: string; number: string }[]): Promise<{ ok: boolean; error?: string }> => {
    const { error } = await supabase.rpc("set_admin_employee_whatsapp", { p_items: items });
    if (error) return { ok: false, error: error.code === "22023" ? "A number is not valid. Please check and try again." : "Couldn't save. Please try again." };
    setNumbers((prev) => {
      const next = new Map(prev);
      for (const it of items) if (it.number) next.set(it.employee_id, it.number); else next.delete(it.employee_id);
      return next;
    });
    return { ok: true };
  }, []);

  return { numbers, state, save, reload: load };
}

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { supabase } from "@/lib/supabase";

const ANOMALY_TYPES = ["SYSTEM_ANOMALY_ERROR", "SYSTEM_ANOMALY_WARNING"];

// Live system-failure alerts for the admin panel (2026-10-03). The
// admin layout has no notification bell (Header.tsx's bell is only on
// employee pages), so this is how Admin actually hears about a new
// system_anomaly_log entry without visiting /admin/system-health.
//
// The notification rows themselves are created by ONE DB trigger
// (notify_admins_of_anomaly — errors immediately, warnings on their
// 5th repeat within an hour); this component only displays them:
// errors as a persistent red toast, warnings as a normal toast, plus a
// pill with the unread count that opens System Health. Rendered
// inline in the admin top bar (not fixed-positioned), so it can never
// cover page content or the avatar.
export default function AdminAnomalyAlerts() {
  const router = useRouter();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [unreadIds, setUnreadIds] = useState<number[]>([]);

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function setup() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || cancelled) return;

      const { data: employee } = await supabase
        .from("employees")
        .select("id")
        .eq("auth_user_id", session.user.id)
        .single();
      if (!employee || cancelled) return;

      setEmployeeId(employee.id);

      const { data: unread } = await supabase
        .from("notification")
        .select("id")
        .eq("employee_id", employee.id)
        .in("type", ANOMALY_TYPES)
        .eq("is_read", false)
        .limit(100);
      // Left the admin panel while this was loading: subscribing now would leave a channel nobody removes, and the next
      // visit would fail on it ("cannot add `postgres_changes` callbacks ... after `subscribe()`").
      if (cancelled) return;
      setUnreadIds((unread || []).map((n) => n.id));

      // Same guard as components/Header.tsx: never reuse a channel of this name that is still being removed.
      const existing = supabase.getChannels().find((ch) => ch.topic === `realtime:admin-anomalies-${employee.id}`);
      if (existing) await supabase.removeChannel(existing);
      if (cancelled) return;

      channel = supabase
        .channel(`admin-anomalies-${employee.id}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notification", filter: `employee_id=eq.${employee.id}` },
          (payload) => {
            const n = payload.new as { id: number; type: string; title: string; message: string };
            if (!ANOMALY_TYPES.includes(n.type)) return;

            setUnreadIds((prev) => [...prev, n.id]);

            const text = `${n.title}\n${n.message}`;
            if (n.type === "SYSTEM_ANOMALY_ERROR") {
              toast.error(text, { id: `anomaly-${n.id}`, duration: Infinity });
            } else {
              toast(text, { id: `anomaly-${n.id}`, icon: "🟠", duration: 10000 });
            }
          }
        )
        .subscribe();
    }

    setup();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  async function openSystemHealth() {
    if (employeeId && unreadIds.length > 0) {
      await supabase
        .from("notification")
        .update({ is_read: true, read_at: new Date().toISOString() })
        .in("id", unreadIds);
    }
    setUnreadIds([]);
    toast.dismiss();
    router.push("/admin/system-health");
  }

  if (unreadIds.length === 0) return null;

  return (
    <button
      onClick={openSystemHealth}
      aria-label={`${unreadIds.length} unread system alerts — open System Health`}
      className="shrink-0 h-9 rounded-full bg-red-600 text-white text-sm font-semibold px-3 shadow-md hover:bg-red-700 transition"
    >
      ⚠ {unreadIds.length}
      <span className="hidden sm:inline"> system alert{unreadIds.length === 1 ? "" : "s"}</span>
    </button>
  );
}

"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Menu, X, Bell } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import SidebarNavLink from "@/components/SidebarNavLink";
import SessionGuard from "@/components/SessionGuard";
import Footer from "@/components/Footer";
import NotificationModal from "@/components/NotificationModal";
import { withNetworkRetry } from "@/lib/currentUser";
import ConnectionRetryNotice from "@/components/ConnectionRetryNotice";

// Sales Coordinator's own area — deliberately a SEPARATE route tree
// from /admin (same precedent Team Leader already set with /team),
// not a role-gated variant of the Admin pages. This keeps every
// existing /admin page's guard and RLS-backed data untouched — a new
// role only ever adds new, narrowly-scoped read access (see the
// Phase 0 RLS policies), never widens what the existing Admin
// surface exposes. Admin can also reach this area (their role passes
// the guard below too) rather than a second copy of this UI living
// inside /admin as well — one owner for this dashboard.
export default function CoordinatorLayout({
  children
}: {
  children: React.ReactNode;
}) {

  const [name, setName] = useState("Coordinator");
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessChecked, setAccessChecked] = useState(false);
  const [connectionLost, setConnectionLost] = useState(false);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    loadCoordinator();
  }, []);

  // Same realtime pattern already proven in components/Header.tsx
  // (Employee/Team-Leader side) — a filtered postgres_changes
  // subscription on notification INSERTs for this employee, with the
  // "remove any existing channel with the same topic first" guard
  // that pattern already carries (handles React Strict-Mode's
  // double-mount in dev without leaking a duplicate channel).
  useEffect(() => {
    if (!employeeId) return;

    let cancelled = false;

    const existing = supabase.getChannels().find((ch) => ch.topic === `realtime:coordinator-${employeeId}`);
    if (existing) {
      supabase.removeChannel(existing);
    }

    const channel = supabase
      .channel(`coordinator-${employeeId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notification", filter: `employee_id=eq.${employeeId}` },
        (payload) => {
          if (cancelled || payload.new?.employee_id !== employeeId) return;
          setUnreadCount((prev) => prev + 1);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [employeeId]);

  async function loadUnreadCount(id: string) {
    const { count } = await supabase
      .from("notification")
      .select("*", { count: "exact", head: true })
      .eq("employee_id", id)
      .eq("is_read", false);

    setUnreadCount(count || 0);
  }

  async function loadNotifications(id: string) {
    const { data } = await supabase
      .from("notification")
      .select("*")
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(50);

    setNotifications(data || []);
  }

  async function handleBellClick() {
    if (!employeeId) return;

    await loadNotifications(employeeId);

    await supabase
      .from("notification")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("employee_id", employeeId)
      .eq("is_read", false);

    setUnreadCount(0);
    setShowNotifications(true);
  }

  const loadCoordinator = async () => {
    setConnectionLost(false);

    // Network-safe (lib/currentUser.ts withNetworkRetry): a dropped connection shows a retry notice instead of /login.
    const sessionRead = await withNetworkRetry(async () => {
      const r = await supabase.auth.getSession();
      return { data: r.data.session, error: r.error };
    });
    if (sessionRead.networkFailed) {
      setConnectionLost(true);
      return;
    }
    const session = sessionRead.data;

    if (!session) {
      router.replace("/login");
      return;
    }

    const employeeRead = await withNetworkRetry(() =>
      supabase.from("employees").select("id, name, role, is_active").eq("auth_user_id", session.user.id).single()
    );
    if (employeeRead.networkFailed) {
      setConnectionLost(true);
      return;
    }
    const data = employeeRead.data;

    if (!data) {
      router.replace("/login");
      return;
    }

    if (!data.is_active) {
      await supabase.auth.signOut();
      router.replace("/login");
      return;
    }

    if (data.role !== "admin" && data.role !== "super_admin" && data.role !== "sales_coordinator") {
      router.replace("/");
      return;
    }

    setName(data.name);
    setAccessChecked(true);
    setEmployeeId(data.id);
    loadUnreadCount(data.id);

  };

  const menu = [
    { name: "Dashboard", href: "/coordinator", icon: "📊" }
  ];

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  return (
    <SessionGuard>
      <div className="min-h-screen supports-[height:100dvh]:min-h-dvh bg-transparent flex">

        {menuOpen && (
          <div
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 bg-black/40 z-40 lg:hidden"
          />
        )}

        <div
          className={`fixed top-0 left-0 z-50 h-screen w-[230px] bg-gradient-to-b from-[#FBF9F4] to-white border-r border-[#e6d9bb] transition-all duration-300 shadow-xl flex flex-col ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          } lg:translate-x-0`}
        >
          <div className="p-3 lg:h-[60px] lg:py-0 lg:px-4 lg:flex lg:items-center bg-gradient-to-r from-[#FBF9F4] to-[#F6EED8] border-b border-[#e6d9bb]">
            <div className="flex items-center gap-4">
              <div className="relative w-16 h-16 lg:w-10 lg:h-10 shrink-0 rounded-2xl lg:rounded-xl bg-white shadow-lg overflow-hidden">
                <Image src="/dpilogo.png" alt="logo" fill className="object-contain scale-150" />
              </div>
              <div>
                <h2 className="font-bold text-slate-800">{name}</h2>
                <p className="text-sm text-slate-500">Sales Coordinator</p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 pt-3 space-y-1">
            {menu.map((item) => (
              <SidebarNavLink
                key={item.href}
                href={item.href}
                icon={item.icon}
                name={item.name}
                active={pathname === item.href}
                onNavigate={() => setMenuOpen(false)}
              />
            ))}

            <div className="p-4 border-t border-[#e6d9bb]">
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center h-11 rounded-xl text-sm font-semibold bg-red-50 text-red-600 hover:bg-red-100 transition"
              >
                Logout
              </button>
            </div>
          </div>
        </div>

        {/* min-w-0 — same reasoning as app/admin/layout.tsx's content
            wrapper: without it, a deeply-nested wide/scrollable
            descendant anywhere on this page (e.g. a horizontally-
            scrollable table) can push this flex item past its
            allotted width and overflow the whole page horizontally,
            since flex items default to min-width:auto (floored at
            content's min-content size) regardless of nesting depth. */}
        <div className="flex-1 lg:ml-[230px] w-full min-w-0 flex flex-col">
          <div className="sticky top-0 z-30 bg-gradient-to-r from-[#FBF9F4]/95 via-[#F6EED8]/95 to-[#EBDDB4]/95 lg:from-[#F6EED8]/95 lg:via-[#F1E5C6]/95 backdrop-blur-xl border-b border-[#e6d9bb] shadow-[0_1px_6px_rgba(156,122,31,0.08)] px-5 h-[60px] flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <button onClick={() => setMenuOpen(true)} aria-label="Open menu" className="lg:hidden h-11 w-11 -ml-2 shrink-0 flex items-center justify-center rounded-xl">
                <Menu size={30} />
              </button>
              <div className="min-w-0">
                {/* 2026-12-09: one line on phones (it wrapped to 2 lines and was cut by the 60px bar) */}
                <h1 className="truncate font-bold text-lg leading-tight lg:text-xl text-slate-800">Coordinator Dashboard</h1>
                <p className="truncate text-slate-500 text-xs">Welcome back, {name}</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={handleBellClick}
                className="relative flex h-11 w-11 items-center justify-center rounded-lg bg-white border border-slate-200 shadow-sm hover:bg-slate-50 transition"
              >
                <Bell size={18} className="text-slate-600" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-5 w-5 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center font-bold animate-pulse">
                    {unreadCount}
                  </span>
                )}
              </button>

              <div className="h-10 w-10 rounded-full bg-gradient-to-br from-[#D4AF37] to-[#9c7a1f] flex items-center justify-center text-white font-bold shadow-lg">
                {name.charAt(0)}
              </div>
            </div>
          </div>

          <div className="p-3 lg:p-5 pb-0 lg:pb-0 flex flex-1 flex-col">
            {/* Page renders only after the access check passed (2026-11-15): no data query goes out with the anon key. */}
            {accessChecked || connectionLost ? children : <p className="py-10 text-center text-sm text-slate-500" aria-busy="true">Checking access...</p>}
            <Footer />
          </div>
          {connectionLost && <ConnectionRetryNotice onRetry={loadCoordinator} />}
        </div>

      </div>

      {showNotifications && (
        <NotificationModal notifications={notifications} onClose={() => setShowNotifications(false)} />
      )}
    </SessionGuard>
  );
}

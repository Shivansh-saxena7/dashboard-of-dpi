"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import SessionGuard from "@/components/SessionGuard";
import { withNetworkRetry } from "@/lib/currentUser";
import ConnectionRetryNotice from "@/components/ConnectionRetryNotice";
import Footer from "@/components/Footer";
import SidebarNavLink, { isNavItemActive } from "@/components/SidebarNavLink";

// Own top-level route section, not bolted onto /admin/* -- mirrors how
// /coordinator is its own gated section rather than an Admin sub-tab.
// Admin also gets full access here (same "Admin is universal" pattern
// used everywhere else in this app -- tickets, leave, lead transfers),
// so an Admin without a dedicated HR account can still see/manage
// everything HR can.
// Salary (Basic Pay, Commission Plans, Payroll Condition Rules,
// Attendance Deduction Rules) stays HR-owned -- HR sets all of this
// policy/compensation data (full read/write), Payroll gets a read-only
// view of the same data at /payroll/salary plus the actual slip-
// issuing controls (Compute, Generate Slip, Bulk Print).
const menu = [
  { name: "Home", href: "/hr", icon: "🏠" },
  { name: "Attendance", href: "/hr/attendance", icon: "🕒" },
  { name: "Candidates", href: "/hr/candidates", icon: "🧑‍🎓" },
  { name: "Documents", href: "/hr/documents", icon: "📄" },
  { name: "Salary", href: "/hr/salary", icon: "💰" },
  { name: "SIM / Email", href: "/hr/sim-assignments", icon: "📱" },
  { name: "Posts", href: "/hr/posts", icon: "📸" }
];

// Sidebar is off-canvas on mobile and pinned on desktop (lg:) -- ported
// verbatim from app/admin/layout.tsx's own proven mechanism (menuOpen
// state, translate-x toggle, dismissible overlay, lg:hidden hamburger)
// rather than inventing a new responsive approach. Before this, the
// sidebar was unconditionally `fixed w-[230px]` with content at an
// unconditional `ml-[230px]` -- on a ~375px phone that's ~61% of the
// screen permanently occupied by the sidebar, with no way to hide it,
// affecting every /hr/* page at once since they all render through
// this one shell.
export default function HrLayout({ children }: { children: React.ReactNode }) {
  const [hrName, setHrName] = useState("HR");
  const [menuOpen, setMenuOpen] = useState(false);
  const [connectionLost, setConnectionLost] = useState(false);
  const [accessChecked, setAccessChecked] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  async function loadHr() {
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
      supabase.from("employees").select("name, role, is_active").eq("auth_user_id", session.user.id).single()
    );
    if (employeeRead.networkFailed) {
      setConnectionLost(true);
      return;
    }
    const data = employeeRead.data;

    if (!data || !data.is_active) {
      if (data && !data.is_active) await supabase.auth.signOut();
      router.replace("/login");
      return;
    }

    if (data.role !== "hr" && data.role !== "admin" && data.role !== "super_admin") {
      router.replace("/");
      return;
    }

    setHrName(data.name);
    setAccessChecked(true);
  }

  useEffect(() => {
    loadHr();
  }, []);

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  return (
    <SessionGuard>
      <div className="min-h-screen supports-[height:100dvh]:min-h-dvh bg-transparent flex">
        {menuOpen && (
          <div onClick={() => setMenuOpen(false)} className="fixed inset-0 bg-black/40 z-40 lg:hidden" />
        )}

        <div
          className={`fixed top-0 left-0 z-50 h-screen w-[230px] bg-gradient-to-b from-[#FBF9F4] to-white border-r border-[#e6d9bb] shadow-xl flex flex-col transition-transform duration-300 ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          } lg:translate-x-0`}
        >
          <div className="p-5 lg:h-[60px] lg:py-0 lg:px-4 flex items-center justify-between gap-3 bg-gradient-to-r from-[#FBF9F4] to-[#F6EED8] border-b border-[#e6d9bb]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative w-12 h-12 lg:w-10 lg:h-10 rounded-2xl lg:rounded-xl bg-white shadow-lg overflow-hidden shrink-0">
                <Image src="/dpilogo.png" alt="logo" fill className="object-contain scale-150" />
              </div>
              <div className="min-w-0">
                <h2 className="font-bold text-slate-800 truncate">{hrName}</h2>
                <p className="text-[10px] font-semibold tracking-[0.15em] text-slate-400 uppercase">HR Portal</p>
              </div>
            </div>
            <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className="lg:hidden shrink-0 h-11 w-11 -mr-2 flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100">
              <X size={22} />
            </button>
          </div>

          <nav className="flex-1 px-3 space-y-1">
            {menu.map((item) => (
              <SidebarNavLink
                key={item.href}
                href={item.href}
                icon={item.icon}
                name={item.name}
                active={isNavItemActive(pathname, item.href, "/hr")}
                onNavigate={() => setMenuOpen(false)}
              />
            ))}
          </nav>

          <div className="p-3">
            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-semibold bg-red-50 text-red-600 hover:bg-red-100 transition"
            >
              Log Out
            </button>
          </div>
        </div>

        {/* min-w-0: same fix as app/admin/layout.tsx -- without it, a
            wide descendant many levels down (e.g. /hr/attendance's own
            overflow-x-auto tables) pushes this flex item wider than its
            allotted space and the whole page goes into horizontal
            overflow, since a descendant's own overflow-x-auto only
            contains overflow for itself, not for this ancestor. */}
        <div className="flex-1 lg:ml-[230px] w-full min-w-0 flex flex-col">
          <div className="lg:hidden sticky top-0 z-30 bg-gradient-to-r from-[#FBF9F4]/95 via-[#F6EED8]/95 to-[#EBDDB4]/95 lg:from-[#F6EED8]/95 lg:via-[#F1E5C6]/95 backdrop-blur-xl border-b border-[#e6d9bb] shadow-[0_1px_6px_rgba(156,122,31,0.08)] px-5 h-[60px] flex items-center gap-4">
            <button onClick={() => setMenuOpen(true)} aria-label="Open menu" className="h-11 w-11 -ml-2 flex items-center justify-center rounded-xl">
              <Menu size={26} />
            </button>
            <p className="font-bold text-slate-800">HR Portal</p>
          </div>

          <div className="p-4 sm:p-6 pb-0 sm:pb-0 flex flex-1 flex-col">
            {/* Page renders only after the access check passed (2026-11-15): no data query goes out with the anon key. */}
            {accessChecked || connectionLost ? children : <p className="py-10 text-center text-sm text-slate-500" aria-busy="true">Checking access...</p>}
            <Footer />
          </div>
          {connectionLost && <ConnectionRetryNotice onRetry={loadHr} />}
        </div>
      </div>
    </SessionGuard>
  );
}

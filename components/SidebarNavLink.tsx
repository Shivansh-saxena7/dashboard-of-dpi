"use client";

import Link from "next/link";
import { NAV_ICONS } from "./navIcons";

// Shared sidebar row for the Admin / HR / Payroll layouts — one owner
// for the row style and the "which item is the current page" rule.
// A section's root (e.g. /admin, /hr) is active only on an exact match;
// any other item is also active on its own sub-pages (/admin/leads/import
// highlights Leads).
export function isNavItemActive(pathname: string, href: string, sectionRoot: string): boolean {
  if (href === sectionRoot) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function SidebarNavLink({
  href,
  icon,
  name,
  active,
  onNavigate,
  tall = false,
  testId
}: {
  href: string;
  icon: string;
  name: string;
  active: boolean;
  onNavigate: () => void;
  // Kept for callers; every item is now at least 44px tall (2026-12-09, admin UI fix 1).
  tall?: boolean;
  testId?: string;
}) {
  // 2026-12-09 (admin UI fix 3): thin line icon (same size and stroke everywhere), gold-tint pill + gold bar when active.
  const Icon = NAV_ICONS[href];
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      data-testid={testId}
      className={`relative flex min-h-11 items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition ${
        active
          ? "bg-[#D4AF37]/15 text-slate-900 before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-full before:bg-[#D4AF37]"
          : "text-slate-600 hover:bg-[#F3ECDA]/60 hover:text-slate-900"
      }`}
    >
      {Icon ? (
        <Icon size={18} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 ${active ? "text-[#9c7a1f]" : "text-slate-400"}`} />
      ) : (
        <span>{icon}</span>
      )}
      {name}
    </Link>
  );
}

"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { motion } from "framer-motion";

// 2026-12-09 (admin UI fix 3): one light brand header for every section (Home v3 tokens) — cream to a soft gold tint,
// a thin gold hairline at the bottom, dark slate title. tone is kept for callers; all tones now look the same.
const TONES = {
  admin: { bg: "from-[#FBF9F4] via-[#FBF9F4] to-[#F3ECDA]", eyebrow: "text-[#9c7a1f]" },
  hr: { bg: "from-[#FBF9F4] via-[#FBF9F4] to-[#F3ECDA]", eyebrow: "text-[#9c7a1f]" },
  payroll: { bg: "from-[#FBF9F4] via-[#FBF9F4] to-[#F3ECDA]", eyebrow: "text-[#9c7a1f]" }
} as const;

// Pages still pass buttons / inputs styled for the old dark banner (white text, white/10 fills, white/20 borders):
// the .page-header-light rules in app/globals.css remap them in one place to outline buttons, 44px tall.
const LIGHT_CONTENT = "page-header-light";

// Shared page header (UI/UX Phase 7, 2026-10-03) — the gradient-banner
// pattern UI/UX Phases 1–5 established on the HR/Payroll pages
// (hr/attendance is the reference), so every Admin page opens the same
// way instead of four different title sizes and two header styles.
//
// actions: buttons — beside the title on wide screens, below it on
// phones. children: an optional extra row (stat chips, tabs) inside
// the banner.
export default function PageHeader({
  eyebrow,
  title,
  description,
  icon: Icon,
  actions,
  children,
  tone = "admin"
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  children?: ReactNode;
  tone?: keyof typeof TONES;
}) {
  const colors = TONES[tone];

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`relative overflow-hidden rounded-[24px] bg-gradient-to-br ${colors.bg} text-slate-900 border border-[#e6d9bb] p-5 sm:p-6 ${LIGHT_CONTENT}`}
    >
      {Icon && (
        <Icon size={170} strokeWidth={1.1} className="absolute -right-8 -bottom-12 text-[#D4AF37]/15 pointer-events-none hidden sm:block" />
      )}

      <div className="relative flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && (
            <p className={`text-[10px] font-semibold tracking-[0.2em] uppercase mb-2 ${colors.eyebrow}`}>{eyebrow}</p>
          )}
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{title}</h1>
          {description && <div className="text-sm text-slate-500 mt-1">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 lg:justify-end lg:shrink-0">{actions}</div>}
      </div>

      {children && <div className="relative mt-5">{children}</div>}
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent" />
    </motion.div>
  );
}

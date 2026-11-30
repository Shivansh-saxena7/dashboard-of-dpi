"use client";
// Admin Home v3 (2026-11-29, round 4): a premium, layered "control room". At a glance: who is doing what today, what is
// left for whom, where the admin must act, and whether the system is fine.
//   Warm page wash with soft gold glows; hero (gold) with tinted KPI tiles; feature cards with their own tinted header
//   band: Needs your action (amber) | Team live board (gold); Lead engine (green, donut) | Visits & bookings + System
//   (stacked); Quick links (champagne); Social (collapsed, loads only when opened).
// Data: the existing Admin Home hooks + get_admin_team_today (one light, admin-only, counts-only call made after the
// first paint). Anything without data is hidden (no "—" tiles, chips or empty bars). The workload (late / untouched)
// is the existing read, started after the first paint. Hero KPIs are sums of the same rows the board shows. No polling.
// Colours: only the existing palette (Header / lead card / Employee Home v3, lib/leadCardLook.ts). English, light only,
// 44px taps, reduced motion turns every animation off, no infinite animation.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpDown, ArrowUpRight, Bell, Briefcase, CalendarClock, CheckCircle2, ChevronDown, Clock,
  FileText, Gauge, Inbox, Info, LayoutGrid, ListChecks, Phone, Recycle, RefreshCw, ShieldCheck, Users
} from "lucide-react";
import AdminSocialDashboard from "@/components/AdminSocialDashboard";
import { useAdminHome } from "@/lib/useAdminHome";
import { useAdminToday } from "@/lib/useAdminToday";
import { useAdminEngine } from "@/lib/useAdminEngine";
import { useAdminSales } from "@/lib/useAdminSales";
import { useAdminTeamToday } from "@/lib/useAdminTeamToday";
import { istHeaderDate, istTime, minutesText, type Severity } from "@/lib/adminHome";
import { GOLD, HAIRLINE, INK, MUTED, TEXT2 } from "@/lib/leadCardLook";
import { actionQueue, boardRows, filterCounts, firstName, greeting, initials, kpis, type BoardFilter, type BoardSort, type Kpi } from "@/lib/adminHomeV3";

// ---- design tokens (existing palette only) ----
type Tint = "gold" | "champagne" | "green" | "amber" | "red";
const T: Record<Tint, { band: string; soft: string; ring: string; text: string; solid: string; chip: string }> = {
  gold: { band: "from-[#F3ECDA] to-[#FFFDF8]", soft: "#FBF9F4", ring: "#e6d9bb", text: "#7d6028", solid: "#D4AF37", chip: "bg-gradient-to-br from-yellow-400 to-amber-500 text-white" },
  champagne: { band: "from-[#FBF9F4] to-[#FFFDF8]", soft: "#FFFDF8", ring: "#e6d9bb", text: "#9c7a1f", solid: "#D4AF37", chip: "bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA] text-[#9c7a1f] ring-1 ring-[#e6d9bb]" },
  green: { band: "from-[#e2f7eb] to-[#FFFDF8]", soft: "#e2f7eb", ring: "#c9ecd8", text: "#166534", solid: "#16a34a", chip: "bg-gradient-to-br from-green-400 to-emerald-600 text-white" },
  amber: { band: "from-[#fff3dc] to-[#FFFDF8]", soft: "#fff3dc", ring: "#fbe3b6", text: "#92400e", solid: "#D4AF37", chip: "bg-gradient-to-br from-amber-300 to-amber-500 text-white" },
  red: { band: "from-[#fff8f5] to-[#FFFDF8]", soft: "#fff8f5", ring: "#fbd5d5", text: "#b42318", solid: "#b42318", chip: "bg-gradient-to-br from-[#fbd5d5] to-[#fff8f5] text-[#b42318] ring-1 ring-[#fbd5d5]" }
};
const SEV_TINT: Record<Severity, Tint> = { critical: "red", warning: "amber", info: "champagne", ok: "green" };
const SHADOW = "shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_1px_2px_rgba(15,23,42,0.04),0_6px_16px_rgba(15,23,42,0.06),0_18px_40px_rgba(15,23,42,0.07)]";
const SHADOW_HOVER = "hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_2px_4px_rgba(15,23,42,0.05),0_10px_24px_rgba(15,23,42,0.08),0_24px_48px_rgba(15,23,42,0.09)]";
const LIFT = "transition duration-200 hover:-translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none";
const ACTION = "bg-gradient-to-br from-green-400 to-emerald-600 text-white shadow-[0_8px_20px_rgba(22,163,74,0.30)]";
const FILTERS: [BoardFilter, string][] = [["all", "All"], ["on_shift", "On shift"], ["late", "Late"], ["not_started", "Not started"], ["on_leave", "On leave"]];
const RING: Record<"green" | "amber" | "grey", string> = { green: "#16a34a", amber: "#D4AF37", grey: "#e2e8f0" };
const KPI_LOOK: Record<Kpi["key"], { tint: Tint; icon: ReactNode }> = {
  on_shift: { tint: "green", icon: <Users size={18} aria-hidden /> },
  calls: { tint: "gold", icon: <Phone size={18} aria-hidden /> },
  results: { tint: "champagne", icon: <ListChecks size={18} aria-hidden /> },
  pending: { tint: "amber", icon: <Clock size={18} aria-hidden /> },
  missed: { tint: "amber", icon: <Bell size={18} aria-hidden /> },
  late: { tint: "red", icon: <AlertTriangle size={18} aria-hidden /> }
};

// ---- motion helpers ----
function Appear({ children, i = 0, className = "" }: { children: ReactNode; i?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.06 * i, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}
function CountUp({ value }: { value: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / 600);
      setShown(Math.round(a + (value - a) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);
  return <span data-value={value}>{shown}</span>;
}
function Bar({ pct, color, label }: { pct: number; color: string; label?: string }) {
  const reduce = useReducedMotion();
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#eef2f7]" role={label ? "img" : undefined} aria-label={label}>
      <motion.div className="h-full rounded-full" style={{ background: color }} initial={{ width: reduce ? `${pct}%` : 0 }} animate={{ width: `${pct}%` }} transition={{ duration: reduce ? 0 : 0.7, ease: "easeOut" }} />
    </div>
  );
}
// Shimmer that runs a few times while loading (never forever); reduced motion = a still block.
function Skeleton({ className }: { className: string }) {
  const reduce = useReducedMotion();
  return (
    <div className={`relative overflow-hidden rounded-2xl bg-[#F3ECDA]/70 ${className}`} aria-hidden>
      {!reduce && (
        <motion.div className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/70 to-transparent" initial={{ x: "-100%" }} animate={{ x: "250%" }} transition={{ duration: 1.2, repeat: 4, ease: "easeInOut" }} />
      )}
    </div>
  );
}

// ---- small parts ----
const RoundChip = ({ tint, children, size = 40 }: { tint: Tint; children: ReactNode; size?: number }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-full shadow-[0_4px_10px_rgba(15,23,42,0.10)] ${T[tint].chip}`} style={{ width: size, height: size }}>{children}</span>
);
function Pill({ tint, children, testId }: { tint: Tint | "mute"; children: ReactNode; testId?: string }) {
  const s = tint === "mute" ? { background: "#eef2f7", color: "#475569", boxShadow: "inset 0 0 0 1px #e2e8f0" } : { background: T[tint].soft, color: T[tint].text, boxShadow: `inset 0 0 0 1px ${T[tint].ring}` };
  return <span data-testid={testId} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold tabular-nums" style={s}>{children}</span>;
}
// Feature card: a 56px tinted header band (round icon chip + title), then the body on a soft white-to-champagne wash.
function FeatureCard({ id, tint, icon, title, right, children, testId, className = "", bodyClass = "" }: {
  id: string; tint: Tint; icon: ReactNode; title: string; right?: ReactNode; children: ReactNode; testId: string; className?: string; bodyClass?: string;
}) {
  return (
    <section aria-labelledby={id} data-testid={testId} data-tint={tint}
      // Big cards only deepen their shadow on hover (no lift): a moving card under the pointer makes its own buttons jump.
      className={`flex flex-col overflow-hidden rounded-[20px] bg-gradient-to-b from-white to-[#FFFDF8] transition-shadow duration-200 ${SHADOW} ${SHADOW_HOVER} ${className}`}
      style={{ boxShadow: undefined, outline: `1px solid ${T[tint].ring}`, outlineOffset: -1 }}>
      <div className={`flex min-h-14 items-center justify-between gap-2 bg-gradient-to-r px-5 py-2 ${T[tint].band}`} style={{ borderBottom: `1px solid ${T[tint].ring}` }}>
        <h2 id={id} className="flex items-center gap-2.5 text-[17px] font-bold" style={{ color: INK }}><RoundChip tint={tint} size={36}>{icon}</RoundChip>{title}</h2>
        {right}
      </div>
      <div className={`flex-1 p-4 sm:p-5 ${bodyClass}`}>{children}</div>
    </section>
  );
}
function RetryButton({ what, onRetry, testId }: { what: string; onRetry: () => void; testId: string }) {
  return (
    <button type="button" onClick={onRetry} data-testid={testId} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
      <RefreshCw size={15} aria-hidden /> Couldn&apos;t load {what}. Try again
    </button>
  );
}
function Delta({ today, yesterday, short = false }: { today: number; yesterday: number; short?: boolean }) {
  if (today === yesterday) return <Pill tint="mute">{short ? "same as yday" : "same as yesterday"}</Pill>;
  const up = today > yesterday;
  return (
    <Pill tint={up ? "green" : "amber"}>
      {up ? <ArrowUpRight size={13} aria-hidden /> : <ArrowDownRight size={13} aria-hidden />}{Math.abs(today - yesterday)} vs {short ? "yday" : "yesterday"}
    </Pill>
  );
}
function KpiTile({ k }: { k: Kpi }) {
  const look = KPI_LOOK[k.key];
  const t = T[look.tint];
  return (
    <div className={`relative flex min-h-[124px] flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-white to-transparent p-4 ${LIFT}`}
      style={{ backgroundColor: t.soft, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.9), inset 0 0 0 1px ${t.ring}, 0 4px 12px rgba(15,23,42,0.05)` }} data-testid={`admin3-kpi-${k.key}`} data-tint={look.tint}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12.5px] font-semibold leading-tight" style={{ color: TEXT2 }}>{k.label}</span>
        <RoundChip tint={look.tint} size={36}>{look.icon}</RoundChip>
      </div>
      <div className="mt-1">
        <span className="block text-[34px] font-semibold leading-none tabular-nums" style={{ color: INK }} data-testid={`admin3-kpi-${k.key}-value`}>
          {k.value === null ? <Skeleton className="h-8 w-14" /> : <CountUp value={k.value} />}
        </span>
        <span className="mt-2 block">{k.value !== null && k.yesterday !== null ? <Delta today={k.value} yesterday={k.yesterday} /> : <Pill tint="mute">today</Pill>}</span>
      </div>
      <span className="absolute inset-x-0 bottom-0 h-1" style={{ background: `linear-gradient(90deg, ${t.solid}, transparent)` }} aria-hidden />
    </div>
  );
}
// Donut (inline SVG): segments draw in; the total sits in the centre.
function Donut({ parts, total }: { parts: { key: string; value: number; color: string }[]; total: number }) {
  const reduce = useReducedMotion();
  const R = 42;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <svg viewBox="0 0 120 120" className="h-36 w-36 shrink-0" role="img" aria-label={parts.map((p) => `${p.value} ${p.key}`).join(", ")} data-testid="admin3-donut">
      <circle cx="60" cy="60" r={R} fill="none" stroke="#eef2f7" strokeWidth="14" />
      {total > 0 &&
        parts.filter((p) => p.value > 0).map((p, i) => {
          const len = (p.value / total) * C;
          const offset = -acc;
          acc += len;
          return (
            <motion.circle key={p.key} cx="60" cy="60" r={R} fill="none" stroke={p.color} strokeWidth="14" strokeLinecap="butt" transform="rotate(-90 60 60)"
              strokeDasharray={`${len} ${C - len}`} initial={{ strokeDashoffset: reduce ? offset : offset + len }} animate={{ strokeDashoffset: offset }}
              transition={{ duration: reduce ? 0 : 0.6, delay: reduce ? 0 : 0.15 * i, ease: "easeOut" }} />
          );
        })}
      <text x="60" y="58" textAnchor="middle" className="tabular-nums" style={{ fontSize: 26, fontWeight: 600, fill: INK }}>{total}</text>
      <text x="60" y="76" textAnchor="middle" style={{ fontSize: 10, fontWeight: 600, fill: MUTED }}>today</text>
    </svg>
  );
}

export default function AdminHomeV3({ employeeId = null }: { employeeId?: string | null } = {}) {
  const home = useAdminHome();
  const today = useAdminToday();
  const engine = useAdminEngine(employeeId);
  const sales = useAdminSales();
  const painted = !today.team.loading || today.team.data !== null;
  const teamNumbers = useAdminTeamToday(painted);
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [sort, setSort] = useState<BoardSort>("attention");
  const [open, setOpen] = useState<string | null>(null);
  const [socialOpen, setSocialOpen] = useState(false);
  const reduce = useReducedMotion();
  const now = Date.now();

  // The workload (late / untouched) is the existing read: started once, after the team has painted.
  const workloadAsked = useRef(false);
  useEffect(() => {
    if (!workloadAsked.current && today.team.data && today.team.data.members.length > 0) {
      workloadAsked.current = true;
      void today.loadWorkload();
    }
  }, [today.team.data, today]);

  const refreshAll = () => {
    home.refresh();
    today.refresh();
    engine.refresh();
    sales.refresh();
    void teamNumbers.reload();
    workloadAsked.current = false;
  };
  const busy = home.system.loading || home.errors.loading || today.tiles.loading || today.team.loading || engine.engine.loading || sales.sales.loading || teamNumbers.state === "loading";
  const allLoaded = !home.system.loading && !home.errors.loading && !home.approvals.loading && !home.noShift.loading;
  const anyFailed = home.system.error || home.errors.error || home.approvals.error || home.noShift.error;
  const rows = actionQueue({
    heartbeats: home.system.data?.heartbeats,
    backup: home.system.data?.backup,
    errors: home.errors.data,
    noShift: home.noShift.data,
    transfers: home.approvals.data?.transfers,
    employeeRequests: home.approvals.data?.employeeRequests,
    positiveJunk: engine.pj.count
  });
  const members = useMemo(() => today.team.data?.members ?? [], [today.team.data]);
  const numbers = teamNumbers.data?.members ?? null;
  const board = useMemo(() => boardRows(members, today.workload.data, numbers, filter, sort), [members, today.workload.data, numbers, filter, sort]);
  const counts = filterCounts(members);
  // A tile without data is hidden (never a wrong 0); while its source is still loading it shows a shimmer.
  const kpiList = kpis(members, today.workload.data, numbers).filter(
    // Overdue leads shows only once its count is in (the workload read starts by itself after the first paint), so it
    // can never sit on a loading blob.
    (k) => k.value !== null || (k.key === "on_shift" ? true : k.key === "late" ? false : teamNumbers.state !== "off")
  );
  const e = engine.engine.data;
  const hb = home.system.data?.heartbeats ?? [];
  const lateJobs = hb.filter((h) => h.severity !== "ok").length;
  const me = teamNumbers.data?.me ?? null;
  const junkToday = e?.junk ? e.junk.sweep[0] + e.junk.admin[0] : 0;
  const engineTotal = e ? e.recycled[0] + e.protections.now + junkToday : 0;
  const backup = home.system.data?.backup ?? null;
  const errs = home.errors.data;
  const systemTone: Severity =
    (errs && errs.errors > 0) || backup?.severity === "critical" ? "critical" : lateJobs > 0 || (errs && errs.warnings > 0) || backup?.severity === "warning" ? "warning" : "ok";
  const systemTint = SEV_TINT[systemTone];

  return (
    <div data-testid="admin-home-v3" className="relative isolate mx-auto w-full max-w-[1560px] space-y-4 px-2 pb-12 pt-2 sm:space-y-6 sm:px-3">
      {/* Warm page wash + soft gold glows (behind everything, never clickable) */}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[28px] bg-gradient-to-b from-[#FBF9F4] to-[#F4EFE3]" aria-hidden>
        <div className="absolute -left-24 top-24 h-80 w-80 rounded-full bg-amber-300/20 blur-3xl" />
        <div className="absolute -right-20 top-[38%] h-96 w-96 rounded-full bg-yellow-400/15 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-72 w-72 rounded-full bg-[#D4AF37]/15 blur-3xl" />
      </div>

      {/* Hero */}
      <Appear>
        <section className={`relative overflow-hidden rounded-[24px] border border-[#D4AF37]/35 bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA] p-5 lg:p-6 ${SHADOW}`} data-testid="admin3-hero">
          <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" aria-hidden />
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-gradient-to-br from-amber-300/35 via-yellow-400/15 to-transparent blur-3xl" aria-hidden />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#9c7a1f]">{istHeaderDate(now)}</p>
              <h1 className="mt-1 text-[28px] font-bold leading-tight sm:text-[32px]" style={{ color: INK }} data-testid="admin3-greeting">
                {greeting(now)}{firstName(me) ? `, ${firstName(me)}` : ""}
              </h1>
              <p className="mt-1 text-[14px]" style={{ color: TEXT2 }}>Here is your team and system at a glance.</p>
            </div>
            <div className="flex items-center gap-3">
              {home.updatedAt && <span className="text-[13px]" style={{ color: MUTED }} data-testid="admin3-updated">Updated {istTime(home.updatedAt)}</span>}
              <button type="button" onClick={refreshAll} disabled={busy} data-testid="admin3-refresh" aria-busy={busy}
                className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-bold disabled:opacity-80 ${LIFT} ${ACTION}`}>
                <RefreshCw size={16} className={busy && !reduce ? "animate-spin" : ""} aria-hidden /> Refresh
              </button>
            </div>
          </div>
          <div className={`relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1 ${kpiList.length >= 6 ? "xl:grid-cols-6" : kpiList.length === 5 ? "xl:grid-cols-5" : kpiList.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`} data-testid="admin3-kpis">
            {kpiList.map((k) => <KpiTile key={k.key} k={k} />)}
          </div>
        </section>
      </Appear>

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Needs your action */}
        <div className="min-w-0 lg:col-span-4">
          <Appear i={1} className="h-full">
            <FeatureCard id="admin3-action-h" testId="admin3-action" tint="amber" icon={<Inbox size={17} aria-hidden />} title="Needs your action" className="h-full" bodyClass="flex flex-col"
              right={allLoaded ? <span className="min-w-7 rounded-full px-2.5 py-0.5 text-center text-[13px] font-bold text-white" style={{ background: rows.length ? "#b42318" : "#16a34a" }} data-testid="admin3-action-count">{rows.length}</span> : null}>
              <div aria-live="polite" aria-busy={!allLoaded} className="flex flex-1 flex-col">
                {!allLoaded ? (
                  <div className="space-y-2.5"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
                ) : rows.length === 0 ? (
                  <div data-testid="admin3-all-clear" className="flex flex-col items-center gap-2 rounded-2xl bg-gradient-to-br from-[#e2f7eb] to-[#FFFDF8] p-6 text-center" style={{ boxShadow: "inset 0 0 0 1px #c9ecd8" }}>
                    <RoundChip tint="green" size={52}><CheckCircle2 size={26} aria-hidden /></RoundChip>
                    <p className="text-[16px] font-bold" style={{ color: "#166534" }}>All clear</p>
                    <p className="text-[13px]" style={{ color: TEXT2 }}>Nothing needs you right now. Nice.</p>
                  </div>
                ) : (
                  <ul className="space-y-2.5" data-testid="admin3-action-list">
                    {rows.map((r) => {
                      const t = T[SEV_TINT[r.severity]];
                      return (
                        <li key={r.key}>
                          <Link href={r.href} data-testid={`admin3-action-${r.key}`} data-severity={r.severity}
                            className={`group relative flex min-h-16 items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r to-white py-3 pl-4 pr-3 ${LIFT}`}
                            style={{ backgroundColor: t.soft, boxShadow: `inset 0 0 0 1px ${t.ring}, 0 2px 8px rgba(15,23,42,0.04)` }}>
                            <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: t.solid }} aria-hidden />
                            <RoundChip tint={SEV_TINT[r.severity]} size={36}>{r.severity === "critical" || r.severity === "warning" ? <AlertTriangle size={17} aria-hidden /> : <Info size={17} aria-hidden />}</RoundChip>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[14.5px] font-bold leading-snug" style={{ color: INK }}>{r.title}</span>
                              <span className="block text-[12.5px]" style={{ color: TEXT2 }}>{r.detail}</span>
                            </span>
                            <ArrowRight size={17} className="shrink-0 transition group-hover:translate-x-0.5 motion-reduce:transform-none" style={{ color: t.text }} aria-hidden />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {anyFailed && <RetryButton what="some of these checks" onRetry={home.refresh} testId="admin3-action-retry" />}
                {engine.pj.count === null && (
                  <button type="button" onClick={engine.checkPositiveJunk} disabled={engine.pj.loading} data-testid="admin3-check-pj"
                    className="mt-auto inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                    <Recycle size={16} style={{ color: GOLD }} aria-hidden /> {engine.pj.loading ? "Checking…" : engine.pj.error ? "Couldn't check. Try again" : "Check positive-history junk"}
                  </button>
                )}
              </div>
            </FeatureCard>
          </Appear>
        </div>

        {/* Team live board */}
        <div className="min-w-0 lg:col-span-8">
          <Appear i={2} className="h-full">
            <FeatureCard id="admin3-team-h" testId="admin3-team" tint="gold" icon={<Users size={17} aria-hidden />} title="Team live board" className="h-full"
              right={today.team.data ? <span className="hidden text-[13px] font-semibold sm:inline" style={{ color: "#7d6028" }} data-testid="admin3-team-summary">{counts.on_shift}/{counts.all} on shift · {counts.not_started} not started · {counts.late} late</span> : null}>
              {today.team.loading && !today.team.data ? (
                <div className="space-y-2.5"><Skeleton className="h-11" /><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
              ) : today.team.error ? (
                <RetryButton what="the team" onRetry={today.retry.team} testId="admin3-team-retry" />
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <div className="-mx-1 flex min-w-0 flex-1 snap-x gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Show" data-testid="admin3-filters">
                      {FILTERS.map(([f, label]) => (
                        <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f} data-testid={`admin3-filter-${f}`}
                          className={`inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13.5px] font-semibold transition ${filter === f ? "bg-gradient-to-r from-yellow-400 to-amber-500 text-slate-900 shadow-sm" : "bg-white"}`}
                          style={filter === f ? undefined : { color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                          {label} <span className="tabular-nums">{counts[f]}</span>
                        </button>
                      ))}
                    </div>
                    <label className="relative flex w-11 shrink-0 items-center overflow-hidden rounded-xl text-[13px] font-semibold sm:w-auto sm:overflow-visible" style={{ color: TEXT2 }}>
                      <span className="sr-only">Sort</span>
                      <ArrowUpDown size={16} className="pointer-events-none absolute left-3.5" style={{ color: GOLD }} aria-hidden />
                      <select value={sort} onChange={(ev) => setSort(ev.target.value as BoardSort)} data-testid="admin3-sort" aria-label="Sort"
                        className="min-h-11 w-full min-w-0 appearance-none rounded-xl bg-white pl-10 text-[14px] font-semibold text-transparent sm:w-auto sm:pr-3 sm:text-slate-900" style={{ boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                        <option value="attention">Needs attention first</option>
                        <option value="name">Name</option>
                        <option value="calls">Calls</option>
                        <option value="pending">Pending results</option>
                        <option value="missed">Missed reminders</option>
                        <option value="late">Overdue leads</option>
                      </select>
                    </label>
                  </div>
                  {teamNumbers.state === "off" && (
                    <p className="mt-2 text-[12px]" style={{ color: MUTED }} data-testid="admin3-numbers-off">Calls and results are not available right now.</p>
                  )}
                  {today.workload.error && <RetryButton what="the workload" onRetry={today.retry.workload} testId="admin3-workload-retry" />}
                  <ul className="mt-3 divide-y divide-[#e8edf3] overflow-hidden rounded-2xl bg-white" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }} data-testid="admin3-team-list">
                    {board.map((r) => {
                      const isOpen = open === r.member.id;
                      const away = r.member.state === "ON_LEAVE" || r.member.state === "DAY_OFF";
                      const showBar = !away && r.calls !== null && r.results !== null;
                      const fill = showBar && r.calls! > 0 ? Math.min(100, Math.round((r.results! / r.calls!) * 100)) : 0;
                      const chips = away
                        ? []
                        : ([
                            ["calls", r.calls, "mute"],
                            ["pending", r.pending, (r.pending ?? 0) > 0 ? "amber" : "mute"],
                            ["missed", r.missed, (r.missed ?? 0) > 0 ? "amber" : "mute"],
                            ["overdue", r.late, (r.late ?? 0) > 0 ? "red" : "mute"],
                            ["untouched", r.untouched, (r.untouched ?? 0) > 0 ? "amber" : "mute"]
                          ] as [string, number | null, Tint | "mute"][]).filter(([, v]) => v !== null);
                      return (
                        <li key={r.member.id} data-testid={`admin3-row-${r.member.id}`} data-attention={r.attention ? "1" : "0"} className="relative transition-colors hover:bg-[#FFFDF8]">
                          {r.attention && <span className="absolute inset-y-0 left-0 w-1 bg-[#D4AF37]" aria-hidden />}
                          <button type="button" onClick={() => setOpen(isOpen ? null : r.member.id)} aria-expanded={isOpen} data-testid={`admin3-row-toggle-${r.member.id}`}
                            className="flex min-h-[68px] w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left">
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA] text-[14px] font-bold"
                              style={{ color: INK, boxShadow: `0 0 0 2.5px ${RING[r.ring]}, 0 0 0 5px #FFFDF8` }} data-ring={r.ring}>{initials(r.member.name)}</span>
                            <span className="min-w-[9rem] flex-1">
                              <span className="block text-[15px] font-bold leading-snug" style={{ color: INK }}>{r.member.name}</span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                <Pill tint={r.severity === "mute" ? "mute" : SEV_TINT[r.severity as Severity]} testId="admin3-row-state">{r.word}{r.member.startedAt ? ` · ${istTime(Date.parse(r.member.startedAt))}` : ""}</Pill>
                              </span>
                            {showBar && (
                                  <span className="mt-2 block max-w-[220px]">
                                    <span className="mb-1 block text-[11.5px] font-semibold" style={{ color: MUTED }}>{`${r.results} result${r.results === 1 ? "" : "s"} / ${r.calls} call${r.calls === 1 ? "" : "s"}`}</span>
                                    <Bar pct={fill} color={fill >= 60 ? "#16a34a" : "#D4AF37"} label={`${r.results} results of ${r.calls} calls`} />
                                  </span>
                                )}
                            </span>
                            {chips.length > 0 && (
                              <span className="order-2 flex w-full flex-wrap gap-1.5 sm:order-none sm:w-auto sm:justify-end" data-testid="admin3-row-numbers">
                                {chips.map(([k, v, tint]) => <Pill key={k} tint={tint}>{v} {k}</Pill>)}
                              </span>
                            )}
                            <ChevronDown size={18} className={`order-1 ml-auto shrink-0 transition-transform motion-reduce:transition-none sm:order-none ${isOpen ? "rotate-180" : ""}`} style={{ color: MUTED }} aria-hidden />
                          </button>
                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.22 }}
                                className="overflow-hidden" data-testid={`admin3-row-detail-${r.member.id}`}>
                                <div className="flex flex-wrap items-center gap-3 px-4 pb-4 text-[13.5px] sm:pl-[4.25rem]" style={{ color: TEXT2 }}>
                                  {!away && r.leads !== null && <span>{`${r.leads} open leads · ${r.late} overdue · ${r.untouched} untouched`}</span>}
                                  <Link href="/admin/leads" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}><Briefcase size={15} style={{ color: GOLD }} aria-hidden /> Open leads</Link>
                                  <Link href="/admin/work-reports" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}><FileText size={15} style={{ color: GOLD }} aria-hidden /> Work report</Link>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </li>
                      );
                    })}
                    {board.length === 0 && <li className="p-4 text-[14px]" style={{ color: TEXT2 }}>Nobody in this group today.</li>}
                  </ul>
                </>
              )}
            </FeatureCard>
          </Appear>
        </div>

        {/* Lead engine today + Quick links */}
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6 lg:col-span-7">
          <Appear i={3} className="flex-1">
            <FeatureCard id="admin3-engine-h" testId="admin3-engine" tint="green" icon={<Activity size={17} aria-hidden />} title="Lead engine today" className="h-full" bodyClass="flex flex-col justify-between gap-3">
              {engine.engine.loading && !e ? (
                <div className="flex gap-4"><Skeleton className="h-36 w-36 rounded-full" /><div className="flex-1 space-y-2.5"><Skeleton className="h-16" /><Skeleton className="h-16" /></div></div>
              ) : engine.engine.error || !e ? (
                <RetryButton what="the lead engine numbers" onRetry={engine.retry} testId="admin3-engine-retry" />
              ) : (
                <>
                  <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-stretch">
                    <Donut total={engineTotal} parts={[
                      { key: "recycled", value: e.recycled[0], color: "#D4AF37" },
                      { key: "given back", value: e.protections.now, color: "#16a34a" },
                      { key: "junk", value: junkToday, color: "#b42318" }
                    ]} />
                    <div className="grid w-full flex-1 grid-cols-1 gap-2">
                      {([
                        ["admin3-recycled", "Recycled", e.recycled[0], e.recycled[1], "gold"],
                        ["admin3-protected", "Given back", e.protections.now, e.protections.yesterday, "green"],
                        ["admin3-junk", "Junk", junkToday, e.junk ? e.junk.sweep[1] + e.junk.admin[1] : null, "red"]
                      ] as [string, string, number, number | null, Tint][]).map(([id, label, t, y, tint]) => (
                        <div key={id} data-testid={id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3 py-2" style={{ background: T[tint].soft, boxShadow: `inset 0 0 0 1px ${T[tint].ring}` }}>
                          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: TEXT2 }}><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: T[tint].solid }} aria-hidden />{label}</span>
                          <span className="ml-auto text-[24px] font-semibold leading-none tabular-nums" style={{ color: INK }}><CountUp value={t} /></span>
                          {y !== null && <span className="w-full text-right sm:w-auto"><Delta today={t} yesterday={y} short /></span>}
                        </div>
                      ))}
                    </div>
                  </div>
                  {teamNumbers.data && (
                    <div className="grid grid-cols-3 gap-2.5" data-testid="admin3-engine-extra">
                      {([
                        ["Added today", teamNumbers.data.engine.added[0], teamNumbers.data.engine.added[1]],
                        ["Assigned today", teamNumbers.data.engine.assigned[0], teamNumbers.data.engine.assigned[1]],
                        ["Without owner", teamNumbers.data.engine.unowned, null]
                      ] as [string, number, number | null][]).map(([label, t, y]) => (
                        <div key={label} className="rounded-2xl bg-white p-3" style={{ boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                          <span className="block text-[12.5px] font-semibold" style={{ color: TEXT2 }}>{label}</span>
                          <span className="mt-1 block text-[22px] font-semibold leading-none tabular-nums" style={{ color: INK }}>{t}</span>
                          {y !== null && <span className="mt-2 block"><Delta today={t} yesterday={y} short /></span>}
                        </div>
                      ))}
                    </div>
                  )}
                  {e.groups.length > 0 && (
                    <ul className="divide-y divide-[#e8edf3] rounded-2xl bg-white px-3" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }} data-testid="admin3-guards">
                      {e.groups.slice(0, 4).map((g) => (
                        <li key={g.key} className="flex min-h-11 items-center justify-between gap-2 text-[13.5px]">
                          <span className="flex items-center gap-2" style={{ color: TEXT2 }}><span className="h-2 w-2 rounded-full" style={{ background: g.today > 0 ? "#D4AF37" : "#e2e8f0" }} aria-hidden />{g.label}</span>
                          <Pill tint={g.today > 0 ? "gold" : "mute"}>{g.today}</Pill>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </FeatureCard>
          </Appear>
          <Appear i={6}>
            <FeatureCard id="admin3-links-h" testId="admin3-links" tint="champagne" icon={<LayoutGrid size={17} aria-hidden />} title="Quick links">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {([
                  ["/admin/leads", "Leads", <Briefcase key="i" size={18} aria-hidden />, "gold"],
                  ["/admin/positive-junk", "Positive junk", <Recycle key="i" size={18} aria-hidden />, "green"],
                  ["/admin/performance-report", "Performance report", <Gauge key="i" size={18} aria-hidden />, "gold"],
                  ["/admin/employees", "Employees", <Users key="i" size={18} aria-hidden />, "champagne"],
                  ["/admin/notifications", "Notifications", <Bell key="i" size={18} aria-hidden />, "amber"],
                  ["/admin/system-health", "System health", <ShieldCheck key="i" size={18} aria-hidden />, "green"]
                ] as [string, string, ReactNode, Tint][]).map(([href, label, icon, tint]) => (
                  <Link key={href} href={href} data-testid={`admin3-link-${label.toLowerCase().replace(/\s+/g, "-")}`}
                    className={`group flex min-h-[84px] items-center gap-3 rounded-2xl bg-gradient-to-br from-white to-[#FBF9F4] px-3.5 text-[14px] font-semibold leading-tight ${LIFT} hover:shadow-[0_8px_20px_rgba(15,23,42,0.08)]`}
                    style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb, 0 2px 6px rgba(15,23,42,0.04)" }}>
                    <RoundChip tint={tint} size={40}>{icon}</RoundChip>
                    <span className="min-w-0 flex-1">{label}</span>
                    <ArrowRight size={15} className="hidden shrink-0 transition group-hover:translate-x-0.5 motion-reduce:transform-none sm:block" style={{ color: "#9c7a1f" }} aria-hidden />
                  </Link>
                ))}
              </div>
            </FeatureCard>
          </Appear>
        </div>

        {/* Visits & bookings + System, stacked */}
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6 lg:col-span-5">
          <Appear i={4}>
            <FeatureCard id="admin3-sales-h" testId="admin3-sales" tint="champagne" icon={<CalendarClock size={17} aria-hidden />} title="Visits & bookings">
              {sales.sales.loading && !sales.sales.data ? (
                <div className="grid grid-cols-3 gap-2.5"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
              ) : sales.sales.error || !sales.sales.data ? (
                <RetryButton what="visits and bookings" onRetry={sales.retry.sales} testId="admin3-sales-retry" />
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    {([
                      ["Visits today", Object.values(sales.sales.data.visits).reduce((s, v) => s + v[0], 0), <CalendarClock key="i" size={16} aria-hidden />, "gold"],
                      ["Bookings today", sales.sales.data.bookingsToday[0], <CheckCircle2 key="i" size={16} aria-hidden />, "green"],
                      ["This month", sales.sales.data.bookingsMonth[0], <Briefcase key="i" size={16} aria-hidden />, "champagne"]
                    ] as [string, number, ReactNode, Tint][]).map(([label, v, icon, tint]) => (
                      <div key={label} className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: T[tint].soft, boxShadow: `inset 0 0 0 1px ${T[tint].ring}` }}>
                        <RoundChip tint={tint} size={32}>{icon}</RoundChip>
                        <span className="text-[26px] font-semibold leading-none tabular-nums" style={{ color: INK }}><CountUp value={v} /></span>
                        <span className="text-[12.5px] font-semibold leading-tight" style={{ color: TEXT2 }}>{label}</span>
                      </div>
                    ))}
                  </div>
                  {teamNumbers.data && teamNumbers.data.to_verify.visits + teamNumbers.data.to_verify.bookings > 0 && (
                    <p className="mt-3 text-[12.5px] font-semibold" style={{ color: "#92400e" }} data-testid="admin3-to-verify">
                      To verify: {teamNumbers.data.to_verify.visits} visit{teamNumbers.data.to_verify.visits === 1 ? "" : "s"} · {teamNumbers.data.to_verify.bookings} booking{teamNumbers.data.to_verify.bookings === 1 ? "" : "s"}
                    </p>
                  )}
                </>
              )}
            </FeatureCard>
          </Appear>
          <Appear i={5} className="flex-1">
            <FeatureCard id="admin3-system-h" testId="admin3-system" tint={home.system.data ? systemTint : "green"} icon={<ShieldCheck size={17} aria-hidden />} title="System" className="h-full" bodyClass="flex flex-col"
              right={<Link href="/admin/system-health" className="inline-flex min-h-11 items-center text-[14px] font-semibold" style={{ color: "#9c7a1f" }}>Details ›</Link>}>
              {home.system.loading && !home.system.data ? (
                <Skeleton className="h-28" />
              ) : home.system.error ? (
                <RetryButton what="the system status" onRetry={home.retry.system} testId="admin3-system-retry" />
              ) : (
                <>
                  <div data-testid="admin3-system-banner" data-tone={systemTone} className="flex items-center gap-3 rounded-2xl bg-gradient-to-r to-[#FFFDF8] p-3"
                    style={{ backgroundColor: T[systemTint].soft, boxShadow: `inset 0 0 0 1px ${T[systemTint].ring}` }}>
                    <RoundChip tint={systemTint} size={34}>{systemTone === "ok" ? <CheckCircle2 size={17} aria-hidden /> : <AlertTriangle size={17} aria-hidden />}</RoundChip>
                    <span className="text-[14.5px] font-bold" style={{ color: T[systemTint].text }}>
                      {systemTone === "ok" ? "All systems normal" : systemTone === "warning" ? "Needs a look" : "Something is wrong"}
                    </span>
                  </div>
                  <ul className="mt-2 flex flex-1 flex-col justify-around divide-y divide-[#e8edf3]" data-testid="admin3-system-status">
                    {([
                      ["Scheduled jobs", lateJobs === 0 ? "All on time" : `${lateJobs} job${lateJobs === 1 ? "" : "s"} late`, lateJobs === 0 ? "ok" : "warning"],
                      ...(backup ? [["Backup", backup.at ? minutesText(Math.round((now - Date.parse(backup.at)) / 60000)) : "never", backup.severity]] : []),
                      ...(errs ? [["Errors today", `${errs.errors} error${errs.errors === 1 ? "" : "s"} · ${errs.warnings} warning${errs.warnings === 1 ? "" : "s"}`, errs.errors > 0 ? "critical" : errs.warnings > 0 ? "warning" : "ok"]] : [])
                    ] as [string, string, Severity][]).map(([label, value, tone]) => (
                      <li key={label} className="flex min-h-12 flex-1 items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-[13.5px] font-semibold" style={{ color: TEXT2 }}><span className="h-2 w-2 rounded-full" style={{ background: T[SEV_TINT[tone]].solid }} aria-hidden />{label}</span>
                        <Pill tint={SEV_TINT[tone]}>{value}</Pill>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </FeatureCard>
          </Appear>
        </div>

      </div>

      <section className={`overflow-hidden rounded-[20px] bg-gradient-to-r from-[#FFFDF8] to-white ${SHADOW}`} style={{ outline: "1px solid #e6d9bb", outlineOffset: -1 }}>
        <button type="button" onClick={() => setSocialOpen((o) => !o)} aria-expanded={socialOpen} aria-controls="admin3-social" data-testid="admin3-social-toggle"
          className="flex min-h-16 w-full items-center justify-between gap-2 px-5 text-left">
          <span className="flex items-center gap-2.5">
            <RoundChip tint="champagne" size={36}><LayoutGrid size={17} aria-hidden /></RoundChip>
            <span>
              <span className="block text-[16px] font-bold" style={{ color: INK }}>Social posts</span>
              <span className="block text-[13px]" style={{ color: TEXT2 }}>Opens here; nothing loads until you open it.</span>
            </span>
          </span>
          <ChevronDown size={20} className={`transition-transform motion-reduce:transition-none ${socialOpen ? "rotate-180" : ""}`} style={{ color: TEXT2 }} aria-hidden />
        </button>
        {socialOpen && (
          <div id="admin3-social" style={{ borderTop: `1px solid ${HAIRLINE}` }} className="p-2">
            <AdminSocialDashboard poll={false} />
          </div>
        )}
      </section>
    </div>
  );
}

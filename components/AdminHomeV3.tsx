"use client";
// Admin Home v3 (2026-11-29, round 2): a premium "control room". At a glance: who is doing what today, what is left
// for whom, where the admin must act, and whether the system is fine.
//   Hero band (full width): greeting + the admin's name + date, Refresh + Updated, 5 KPI tiles.
//   12-column grid: Needs your action (priority inbox, sticky) | Team live board (filters, sort, expandable rows);
//   Lead engine today (segmented bar + extra tiles) | Visits & bookings | System; Quick links; Social (collapsed).
// Data: the existing Admin Home hooks + get_admin_team_today (one light, admin-only, counts-only call made after the
// first paint; when it is missing or slow the board shows shift + workload and "—"). The workload (late / untouched) is
// the existing read, started after the first paint. Hero KPIs are sums of the same rows the board shows. No polling.
// Colours: only the existing palette (Header / lead card / lead detail modal, lib/leadCardLook.ts). English, light
// only, 44px taps, reduced motion turns every animation off.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Bell, Briefcase, CalendarClock, CheckCircle2, ChevronDown, Clock, FileText, Gauge, Inbox,
  LayoutGrid, ListChecks, Phone, Recycle, RefreshCw, ShieldCheck, Users, Activity, Info
} from "lucide-react";
import AdminSocialDashboard from "@/components/AdminSocialDashboard";
import { useAdminHome } from "@/lib/useAdminHome";
import { useAdminToday } from "@/lib/useAdminToday";
import { useAdminEngine } from "@/lib/useAdminEngine";
import { useAdminSales } from "@/lib/useAdminSales";
import { useAdminTeamToday } from "@/lib/useAdminTeamToday";
import { istHeaderDate, istTime, minutesText, type Severity } from "@/lib/adminHome";
import { GOLD, HAIRLINE, INK, MUTED, TEXT2 } from "@/lib/leadCardLook";
import { actionQueue, boardRows, filterCounts, greeting, initials, kpis, type BoardFilter, type BoardSort, type Kpi } from "@/lib/adminHomeV3";

// ---- design tokens (existing palette only) ----
const PRIMARY_SURFACE = "bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA] border border-[#D4AF37]/40";
const SHADOW = "shadow-[0_1px_2px_rgba(15,23,42,0.04),0_4px_12px_rgba(15,23,42,0.05),0_12px_32px_rgba(15,23,42,0.06)]";
const CARD = `rounded-[20px] border bg-white ${SHADOW} transition-shadow duration-200 hover:shadow-[0_2px_4px_rgba(15,23,42,0.05),0_8px_20px_rgba(15,23,42,0.07),0_18px_40px_rgba(15,23,42,0.08)]`;
const EYEBROW = "text-[11px] font-semibold uppercase tracking-[0.2em] text-[#9c7a1f]";
const ACTION = "bg-gradient-to-br from-green-400 to-emerald-600 text-white shadow-[0_8px_20px_rgba(22,163,74,0.30)]";
const TONE: Record<Severity | "mute", { bg: string; ring: string; text: string; rail: string }> = {
  critical: { bg: "#fff8f5", ring: "#fbd5d5", text: "#b42318", rail: "#b42318" },
  warning: { bg: "#fff3dc", ring: "#fbe3b6", text: "#92400e", rail: "#92400e" },
  info: { bg: "#FBF9F4", ring: "#e6d9bb", text: "#7d6028", rail: "#D4AF37" },
  ok: { bg: "#e2f7eb", ring: "#c9ecd8", text: "#166534", rail: "#16a34a" },
  mute: { bg: "#eef2f7", ring: "#e2e8f0", text: "#475569", rail: "#e2e8f0" }
};
const RING: Record<"green" | "amber" | "grey", string> = { green: "#16a34a", amber: "#D4AF37", grey: "#e2e8f0" };
const FILTERS: [BoardFilter, string][] = [["all", "All"], ["on_shift", "On shift"], ["late", "Late"], ["not_started", "Not started"], ["on_leave", "On leave"]];

// ---- motion helpers ----
function Appear({ children, i = 0, className = "" }: { children: ReactNode; i?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 * i, ease: "easeOut" }}>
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
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#eef2f7]" role={label ? "img" : undefined} aria-label={label}>
      <motion.div className="h-full rounded-full" style={{ background: color }} initial={{ width: reduce ? `${pct}%` : 0 }} animate={{ width: `${pct}%` }} transition={{ duration: reduce ? 0 : 0.7, ease: "easeOut" }} />
    </div>
  );
}
const Skeleton = ({ className }: { className: string }) => <div className={`animate-pulse rounded-2xl bg-[#F3ECDA]/60 motion-reduce:animate-none ${className}`} aria-hidden />;

// ---- small parts ----
const IconChip = ({ children, tone = "info" }: { children: ReactNode; tone?: Severity | "mute" }) => (
  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: TONE[tone].bg, color: tone === "info" ? GOLD : TONE[tone].text, boxShadow: `inset 0 0 0 1px ${TONE[tone].ring}` }}>{children}</span>
);
function Badge({ tone, children, testId }: { tone: Severity | "mute"; children: ReactNode; testId?: string }) {
  const t = TONE[tone];
  return <span data-testid={testId} data-tone={tone} className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold tabular-nums" style={{ background: t.bg, color: t.text, boxShadow: `inset 0 0 0 1px ${t.ring}` }}>{children}</span>;
}
function SectionHead({ id, icon, title, right }: { id: string; icon: ReactNode; title: string; right?: ReactNode }) {
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="flex items-center gap-2.5 text-[17px] font-bold" style={{ color: INK }}><IconChip>{icon}</IconChip>{title}</h2>
        {right}
      </div>
      <div className="mt-3 h-px w-16 rounded-full bg-gradient-to-r from-[#D4AF37] to-transparent" aria-hidden />
    </div>
  );
}
function RetryButton({ what, onRetry, testId }: { what: string; onRetry: () => void; testId: string }) {
  return (
    <button type="button" onClick={onRetry} data-testid={testId} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
      <RefreshCw size={15} aria-hidden /> Couldn&apos;t load {what}. Try again
    </button>
  );
}
function Delta({ today, yesterday }: { today: number; yesterday: number }) {
  if (today === yesterday) return <span className="text-[12px] font-medium" style={{ color: MUTED }}>same as yesterday</span>;
  const up = today > yesterday;
  return (
    <span className="inline-flex items-center gap-0.5 text-[12px] font-semibold" style={{ color: up ? "#166534" : "#92400e" }}>
      {up ? <ArrowUpRight size={13} aria-hidden /> : <ArrowDownRight size={13} aria-hidden />}{Math.abs(today - yesterday)} vs yesterday
    </span>
  );
}
const KPI_ICON: Record<Kpi["key"], ReactNode> = {
  on_shift: <Users size={18} aria-hidden />, calls: <Phone size={18} aria-hidden />, results: <ListChecks size={18} aria-hidden />, pending: <Clock size={18} aria-hidden />, late: <AlertTriangle size={18} aria-hidden />
};
function KpiTile({ k }: { k: Kpi }) {
  const warn = (k.key === "pending" || k.key === "late") && (k.value ?? 0) > 0;
  return (
    <div className="flex min-h-[104px] flex-col justify-between rounded-2xl bg-white/85 p-4 backdrop-blur-sm" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}, 0 2px 8px rgba(15,23,42,0.05)` }} data-testid={`admin3-kpi-${k.key}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold" style={{ color: TEXT2 }}>{k.label}</span>
        <IconChip tone={warn ? "warning" : "info"}>{KPI_ICON[k.key]}</IconChip>
      </div>
      <div>
        <span className="block text-[32px] font-semibold leading-none tabular-nums" style={{ color: INK }} data-testid={`admin3-kpi-${k.key}-value`}>
          {k.value === null ? "—" : <CountUp value={k.value} />}
        </span>
        {k.value !== null && k.yesterday !== null ? <Delta today={k.value} yesterday={k.yesterday} /> : <span className="text-[12px]" style={{ color: MUTED }}>{k.value === null ? "Not available yet" : "today"}</span>}
      </div>
    </div>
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
  const kpiList = kpis(members, today.workload.data, numbers, today.tiles.data ? { calls: today.tiles.data.calls, results: today.tiles.data.results } : null);
  const e = engine.engine.data;
  const hb = home.system.data?.heartbeats ?? [];
  const lateJobs = hb.filter((h) => h.severity !== "ok").length;
  const me = teamNumbers.data?.me ?? null;
  const junkToday = e?.junk ? e.junk.sweep[0] + e.junk.admin[0] : 0;
  const engineTotal = e ? e.recycled[0] + e.protections.now + junkToday : 0;
  const pct = (n: number) => (engineTotal === 0 || n === 0 ? 0 : Math.max(4, Math.round((n / engineTotal) * 100)));

  return (
    <div data-testid="admin-home-v3" className="mx-auto w-full max-w-[1560px] space-y-6 px-1 pb-12">
      {/* Hero band */}
      <Appear>
        <section className={`relative overflow-hidden rounded-[24px] ${PRIMARY_SURFACE} p-5 ${SHADOW} lg:p-6`} data-testid="admin3-hero">
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-gradient-to-br from-amber-300/35 via-yellow-400/15 to-transparent blur-3xl" aria-hidden />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className={EYEBROW}>{istHeaderDate(now)}</p>
              <h1 className="mt-1 text-[28px] font-bold leading-tight sm:text-[32px]" style={{ color: INK }} data-testid="admin3-greeting">
                {greeting(now)}{me ? `, ${me.trim().split(/\s+/)[0]}` : ""}
              </h1>
              <p className="mt-1 text-[14px]" style={{ color: TEXT2 }}>Here is your team and system at a glance.</p>
            </div>
            <div className="flex items-center gap-3">
              {home.updatedAt && <span className="text-[13px]" style={{ color: MUTED }} data-testid="admin3-updated">Updated {istTime(home.updatedAt)}</span>}
              <button type="button" onClick={refreshAll} disabled={busy} data-testid="admin3-refresh" aria-busy={busy}
                className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-bold transition hover:-translate-y-0.5 disabled:opacity-80 motion-reduce:transform-none ${ACTION}`}>
                <RefreshCw size={16} className={busy && !reduce ? "animate-spin" : ""} aria-hidden /> Refresh
              </button>
            </div>
          </div>
          <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" data-testid="admin3-kpis">
            {kpiList.map((k) => <KpiTile key={k.key} k={k} />)}
          </div>
        </section>
      </Appear>

      <div className="grid gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Needs your action */}
        <div className="lg:col-span-4">
          <Appear i={1} className="h-full">
            <section className={`${CARD} h-full p-5 lg:sticky lg:top-4 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-action-h" data-testid="admin3-action">
              <SectionHead id="admin3-action-h" icon={<Inbox size={18} aria-hidden />} title="Needs your action"
                right={allLoaded ? <span className="rounded-full px-2.5 py-0.5 text-[13px] font-bold text-white" style={{ background: INK }} data-testid="admin3-action-count">{rows.length}</span> : null} />
              <div aria-live="polite" aria-busy={!allLoaded}>
                {!allLoaded ? (
                  <div className="space-y-2"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
                ) : rows.length === 0 ? (
                  <div data-testid="admin3-all-clear" className="flex flex-col items-center gap-2 rounded-2xl p-6 text-center" style={{ background: TONE.ok.bg, boxShadow: `inset 0 0 0 1px ${TONE.ok.ring}` }}>
                    <CheckCircle2 size={32} style={{ color: TONE.ok.text }} aria-hidden />
                    <p className="text-[16px] font-bold" style={{ color: TONE.ok.text }}>All clear</p>
                    <p className="text-[13px]" style={{ color: TEXT2 }}>Nothing needs you right now.</p>
                  </div>
                ) : (
                  <ul className="space-y-2.5" data-testid="admin3-action-list">
                    {rows.map((r) => (
                      <li key={r.key}>
                        <Link href={r.href} data-testid={`admin3-action-${r.key}`} data-severity={r.severity}
                          className="group relative flex min-h-16 items-center gap-3 overflow-hidden rounded-2xl bg-white py-3 pl-4 pr-3 transition hover:-translate-y-0.5 motion-reduce:transform-none"
                          style={{ boxShadow: `inset 0 0 0 1px ${TONE[r.severity].ring}, 0 2px 8px rgba(15,23,42,0.04)` }}>
                          <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: TONE[r.severity].rail }} aria-hidden />
                          <IconChip tone={r.severity}>{r.severity === "critical" || r.severity === "warning" ? <AlertTriangle size={18} aria-hidden /> : <Info size={18} aria-hidden />}</IconChip>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14.5px] font-bold leading-snug" style={{ color: INK }}>{r.title}</span>
                            <span className="block text-[12.5px]" style={{ color: TEXT2 }}>{r.detail}</span>
                          </span>
                          <ArrowRight size={17} className="shrink-0 transition group-hover:translate-x-0.5 motion-reduce:transform-none" style={{ color: TONE[r.severity].text }} aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {anyFailed && <RetryButton what="some of these checks" onRetry={home.refresh} testId="admin3-action-retry" />}
                {engine.pj.count === null && (
                  <button type="button" onClick={engine.checkPositiveJunk} disabled={engine.pj.loading} data-testid="admin3-check-pj"
                    className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                    <Recycle size={16} style={{ color: GOLD }} aria-hidden /> {engine.pj.loading ? "Checking…" : engine.pj.error ? "Couldn't check. Try again" : "Check positive-history junk"}
                  </button>
                )}
              </div>
            </section>
          </Appear>
        </div>

        {/* Team live board */}
        <div className="lg:col-span-8">
          <Appear i={2} className="h-full">
            <section className={`${CARD} h-full p-5 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-team-h" data-testid="admin3-team">
              <SectionHead id="admin3-team-h" icon={<Users size={18} aria-hidden />} title="Team live board"
                right={today.team.data ? <span className="text-[13px] font-semibold" style={{ color: TEXT2 }} data-testid="admin3-team-summary">{counts.on_shift}/{counts.all} on shift · {counts.not_started} not started · {counts.late} late</span> : null} />
              {today.team.loading && !today.team.data ? (
                <div className="space-y-2"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
              ) : today.team.error ? (
                <RetryButton what="the team" onRetry={today.retry.team} testId="admin3-team-retry" />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
                      {FILTERS.map(([f, label]) => (
                        <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f} data-testid={`admin3-filter-${f}`}
                          className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold transition ${filter === f ? "bg-gradient-to-r from-yellow-400 to-amber-500 text-slate-900 shadow-sm" : "bg-white"}`}
                          style={filter === f ? undefined : { color: TEXT2, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                          {label} <span className="tabular-nums opacity-80">{counts[f]}</span>
                        </button>
                      ))}
                    </div>
                    <label className="ml-auto flex items-center gap-2 text-[13px] font-semibold" style={{ color: TEXT2 }}>
                      Sort
                      <select value={sort} onChange={(ev) => setSort(ev.target.value as BoardSort)} data-testid="admin3-sort"
                        className="min-h-11 rounded-xl bg-white px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                        <option value="attention">Needs attention first</option>
                        <option value="name">Name</option>
                        <option value="calls">Calls</option>
                        <option value="pending">Pending results</option>
                        <option value="late">Late follow-ups</option>
                      </select>
                    </label>
                  </div>
                  {teamNumbers.state === "off" && (
                    <p className="mt-3 rounded-xl bg-[#FBF9F4] px-3 py-2 text-[12.5px]" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }} data-testid="admin3-numbers-off">
                      Calls, results and pending are not available right now. Shift and workload are shown.
                    </p>
                  )}
                  {today.workload.error && <RetryButton what="the workload" onRetry={today.retry.workload} testId="admin3-workload-retry" />}
                  <ul className="mt-4 space-y-2.5" data-testid="admin3-team-list">
                    {board.map((r) => {
                      const isOpen = open === r.member.id;
                      const fill = r.calls && r.calls > 0 && r.results !== null ? Math.min(100, Math.round((r.results / r.calls) * 100)) : 0;
                      const n = (v: number | null) => (v === null ? "—" : String(v));
                      return (
                        <li key={r.member.id} data-testid={`admin3-row-${r.member.id}`} data-attention={r.attention ? "1" : "0"}
                          className="relative overflow-hidden rounded-2xl bg-white transition hover:-translate-y-0.5 motion-reduce:transform-none"
                          style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}, 0 2px 8px rgba(15,23,42,0.04)` }}>
                          {r.attention && <span className="absolute inset-y-0 left-0 w-1.5 bg-[#D4AF37]" aria-hidden />}
                          <button type="button" onClick={() => setOpen(isOpen ? null : r.member.id)} aria-expanded={isOpen} data-testid={`admin3-row-toggle-${r.member.id}`}
                            className="flex min-h-[68px] w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left">
                            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FBF9F4] text-[14px] font-bold"
                              style={{ color: INK, boxShadow: `0 0 0 2.5px ${RING[r.ring]}, inset 0 0 0 1px #e6d9bb` }} data-ring={r.ring}>{initials(r.member.name)}</span>
                            <span className="min-w-[9rem] flex-1">
                              <span className="block text-[15px] font-bold leading-snug" style={{ color: INK }}>{r.member.name}</span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <Badge tone={r.severity as Severity | "mute"} testId="admin3-row-state">{r.word}{r.member.startedAt ? ` · ${istTime(Date.parse(r.member.startedAt))}` : ""}</Badge>
                              </span>
                            </span>
                            <span className="w-full sm:w-36" aria-hidden={r.calls === null}>
                              <span className="mb-1 block text-[11.5px] font-semibold" style={{ color: MUTED }}>{r.calls === null ? "Results / calls —" : `${n(r.results)} result${r.results === 1 ? "" : "s"} / ${n(r.calls)} call${r.calls === 1 ? "" : "s"}`}</span>
                              <Bar pct={fill} color={fill >= 60 ? "#16a34a" : "#D4AF37"} label={r.calls === null ? undefined : `${r.results} results of ${r.calls} calls`} />
                            </span>
                            <span className="flex flex-wrap gap-1.5" data-testid="admin3-row-numbers">
                              <Badge tone="mute">{n(r.calls)} calls</Badge>
                              <Badge tone={(r.pending ?? 0) > 0 ? "warning" : "mute"}>{n(r.pending)} pending</Badge>
                              <Badge tone={(r.late ?? 0) > 0 ? "critical" : "mute"}>{n(r.late)} late</Badge>
                              <Badge tone={(r.untouched ?? 0) > 0 ? "warning" : "mute"}>{n(r.untouched)} untouched</Badge>
                            </span>
                            <ChevronDown size={18} className={`ml-auto shrink-0 transition-transform motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`} style={{ color: MUTED }} aria-hidden />
                          </button>
                          <AnimatePresence initial={false}>
                            {isOpen && (
                              <motion.div initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.22 }}
                                className="overflow-hidden" data-testid={`admin3-row-detail-${r.member.id}`}>
                                <div className="flex flex-wrap items-center gap-3 px-4 pb-4 pl-[4.25rem] text-[13.5px]" style={{ color: TEXT2 }}>
                                  <span>{r.leads === null ? "Workload loading…" : `${r.leads} open leads · ${r.late} late follow-ups · ${r.untouched} untouched`}</span>
                                  <Link href="/admin/leads" className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}><Briefcase size={15} style={{ color: GOLD }} aria-hidden /> Open leads</Link>
                                  <Link href="/admin/work-reports" className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}><FileText size={15} style={{ color: GOLD }} aria-hidden /> Work report</Link>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </li>
                      );
                    })}
                    {board.length === 0 && <li className="rounded-2xl bg-[#FBF9F4] p-4 text-[14px]" style={{ color: TEXT2 }}>Nobody in this group today.</li>}
                  </ul>
                </>
              )}
            </section>
          </Appear>
        </div>

        {/* Lead engine today */}
        <div className="lg:col-span-7">
          <Appear i={3} className="h-full">
            <section className={`${CARD} h-full p-5 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-engine-h" data-testid="admin3-engine">
              <SectionHead id="admin3-engine-h" icon={<Activity size={18} aria-hidden />} title="Lead engine today" />
              {engine.engine.loading && !e ? (
                <div className="space-y-2"><Skeleton className="h-6" /><Skeleton className="h-20" /></div>
              ) : engine.engine.error || !e ? (
                <RetryButton what="the lead engine numbers" onRetry={engine.retry} testId="admin3-engine-retry" />
              ) : (
                <>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#eef2f7]" data-testid="admin3-engine-bar" role="img"
                    aria-label={`${e.recycled[0]} recycled, ${e.protections.now} given back, ${junkToday} junk`}>
                    {engineTotal > 0 && (
                      <>
                        <motion.span style={{ background: "#D4AF37" }} initial={{ width: reduce ? `${pct(e.recycled[0])}%` : 0 }} animate={{ width: `${pct(e.recycled[0])}%` }} transition={{ duration: reduce ? 0 : 0.7 }} />
                        <motion.span style={{ background: "#16a34a" }} initial={{ width: reduce ? `${pct(e.protections.now)}%` : 0 }} animate={{ width: `${pct(e.protections.now)}%` }} transition={{ duration: reduce ? 0 : 0.7, delay: 0.05 }} />
                        <motion.span style={{ background: "#b42318" }} initial={{ width: reduce ? `${pct(junkToday)}%` : 0 }} animate={{ width: `${pct(junkToday)}%` }} transition={{ duration: reduce ? 0 : 0.7, delay: 0.1 }} />
                      </>
                    )}
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2.5">
                    {[
                      ["admin3-recycled", "Recycled", e.recycled[0], e.recycled[1], "#D4AF37"],
                      ["admin3-protected", "Given back", e.protections.now, e.protections.yesterday, "#16a34a"],
                      ["admin3-junk", "Junk", junkToday, e.junk ? e.junk.sweep[1] + e.junk.admin[1] : null, "#b42318"]
                    ].map(([id, label, t, y, color]) => (
                      <div key={id as string} data-testid={id as string} className="rounded-2xl bg-white p-3" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: TEXT2 }}><span className="h-2.5 w-2.5 rounded-full" style={{ background: color as string }} aria-hidden />{label}</span>
                        <span className="mt-1 block text-[26px] font-semibold leading-none tabular-nums" style={{ color: INK }}><CountUp value={t as number} /></span>
                        {y !== null && <Delta today={t as number} yesterday={y as number} />}
                      </div>
                    ))}
                  </div>
                  {teamNumbers.data && (
                    <div className="mt-3 grid grid-cols-3 gap-2.5" data-testid="admin3-engine-extra">
                      {[
                        ["Added today", teamNumbers.data.engine.added[0], teamNumbers.data.engine.added[1]],
                        ["Assigned today", teamNumbers.data.engine.assigned[0], teamNumbers.data.engine.assigned[1]],
                        ["Without owner", teamNumbers.data.engine.unowned, null]
                      ].map(([label, t, y]) => (
                        <div key={label as string} className="rounded-2xl bg-[#FBF9F4] p-3" style={{ boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                          <span className="block text-[12.5px] font-semibold" style={{ color: TEXT2 }}>{label}</span>
                          <span className="mt-1 block text-[22px] font-semibold leading-none tabular-nums" style={{ color: INK }}>{t as number}</span>
                          {y !== null && <Delta today={t as number} yesterday={y as number} />}
                        </div>
                      ))}
                    </div>
                  )}
                  {e.groups.length > 0 && (
                    <ul className="mt-4 divide-y divide-[#e8edf3]" data-testid="admin3-guards">
                      {e.groups.slice(0, 4).map((g) => (
                        <li key={g.key} className="flex min-h-10 items-center justify-between gap-2 text-[13.5px]">
                          <span style={{ color: TEXT2 }}>{g.label}</span>
                          <span className="font-bold tabular-nums" style={{ color: INK }}>{g.today}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          </Appear>
        </div>

        {/* Visits & bookings */}
        <div className="lg:col-span-5">
          <Appear i={4} className="h-full">
            <section className={`${CARD} h-full p-5 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-sales-h" data-testid="admin3-sales">
              <SectionHead id="admin3-sales-h" icon={<CalendarClock size={18} aria-hidden />} title="Visits & bookings" />
              {sales.sales.loading && !sales.sales.data ? (
                <Skeleton className="h-28" />
              ) : sales.sales.error || !sales.sales.data ? (
                <RetryButton what="visits and bookings" onRetry={sales.retry.sales} testId="admin3-sales-retry" />
              ) : (
                <div className="flex h-[calc(100%-4.5rem)] flex-col justify-between gap-2.5">
                  {[
                    ["Visits today", Object.values(sales.sales.data.visits).reduce((s, v) => s + v[0], 0), <CalendarClock key="i" size={17} aria-hidden />],
                    ["Bookings today", sales.sales.data.bookingsToday[0], <CheckCircle2 key="i" size={17} aria-hidden />],
                    ["Bookings this month", sales.sales.data.bookingsMonth[0], <Briefcase key="i" size={17} aria-hidden />]
                  ].map(([label, v, icon]) => (
                    <div key={label as string} className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-3" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                      <IconChip>{icon}</IconChip>
                      <span className="min-w-0 flex-1 text-[13.5px] font-semibold" style={{ color: TEXT2 }}>{label}</span>
                      <span className="text-[22px] font-semibold tabular-nums" style={{ color: INK }}><CountUp value={v as number} /></span>
                    </div>
                  ))}
                  {teamNumbers.data && (teamNumbers.data.to_verify.visits + teamNumbers.data.to_verify.bookings > 0) && (
                    <p className="text-[12.5px] font-semibold" style={{ color: TONE.warning.text }} data-testid="admin3-to-verify">
                      To verify: {teamNumbers.data.to_verify.visits} visit{teamNumbers.data.to_verify.visits === 1 ? "" : "s"} · {teamNumbers.data.to_verify.bookings} booking{teamNumbers.data.to_verify.bookings === 1 ? "" : "s"}
                    </p>
                  )}
                </div>
              )}
            </section>
          </Appear>
        </div>

        {/* System + quick links */}
        <div className="lg:col-span-4">
          <Appear i={5} className="h-full">
            <section className={`${CARD} h-full p-5 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-system-h" data-testid="admin3-system">
              <SectionHead id="admin3-system-h" icon={<ShieldCheck size={18} aria-hidden />} title="System"
                right={<Link href="/admin/system-health" className="inline-flex min-h-11 items-center text-[14px] font-semibold" style={{ color: GOLD }}>Details ›</Link>} />
              {home.system.loading && !home.system.data ? (
                <Skeleton className="h-10" />
              ) : home.system.error ? (
                <RetryButton what="the system status" onRetry={home.retry.system} testId="admin3-system-retry" />
              ) : (
                <ul className="space-y-2" data-testid="admin3-system-status">
                  {[
                    ["Scheduled jobs", lateJobs === 0 ? "All on time" : `${lateJobs} job${lateJobs === 1 ? "" : "s"} late`, (lateJobs === 0 ? "ok" : "warning") as Severity],
                    ...(home.system.data?.backup ? [["Backup", home.system.data.backup.at ? minutesText(Math.round((now - Date.parse(home.system.data.backup.at)) / 60000)) : "never", home.system.data.backup.severity] as [string, string, Severity]] : []),
                    ...(home.errors.data ? [["Errors today", `${home.errors.data.errors} error${home.errors.data.errors === 1 ? "" : "s"} · ${home.errors.data.warnings} warning${home.errors.data.warnings === 1 ? "" : "s"}`, (home.errors.data.errors > 0 ? "critical" : home.errors.data.warnings > 0 ? "warning" : "ok") as Severity] as [string, string, Severity]] : [])
                  ].map(([label, value, tone]) => (
                    <li key={label as string} className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-white px-3" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                      <span className="text-[13.5px] font-semibold" style={{ color: TEXT2 }}>{label as string}</span>
                      <Badge tone={tone as Severity}>{value as string}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </Appear>
        </div>
        <div className="lg:col-span-8">
          <Appear i={6} className="h-full">
            <section className={`${CARD} h-full p-5 lg:p-6`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-links-h" data-testid="admin3-links">
              <SectionHead id="admin3-links-h" icon={<LayoutGrid size={18} aria-hidden />} title="Quick links" />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {([
                  ["/admin/leads", "Leads", <Briefcase key="i" size={17} aria-hidden />],
                  ["/admin/positive-junk", "Positive junk", <Recycle key="i" size={17} aria-hidden />],
                  ["/admin/performance-report", "Performance report", <Gauge key="i" size={17} aria-hidden />],
                  ["/admin/employees", "Employees", <Users key="i" size={17} aria-hidden />],
                  ["/admin/notifications", "Notifications", <Bell key="i" size={17} aria-hidden />],
                  ["/admin/system-health", "System health", <ShieldCheck key="i" size={17} aria-hidden />]
                ] as [string, string, ReactNode][]).map(([href, label, icon]) => (
                  <Link key={href} href={href} data-testid={`admin3-link-${label.toLowerCase().replace(/\s+/g, "-")}`}
                    className="flex min-h-14 items-center gap-2.5 rounded-2xl bg-[#FBF9F4] px-3 text-[14px] font-semibold leading-tight transition hover:-translate-y-0.5 motion-reduce:transform-none"
                    style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                    <span style={{ color: GOLD }}>{icon}</span>{label}
                  </Link>
                ))}
              </div>
            </section>
          </Appear>
        </div>
      </div>

      <section className={CARD} style={{ borderColor: HAIRLINE }}>
        <button type="button" onClick={() => setSocialOpen((o) => !o)} aria-expanded={socialOpen} aria-controls="admin3-social" data-testid="admin3-social-toggle"
          className="flex min-h-16 w-full items-center justify-between gap-2 px-5 text-left lg:px-6">
          <span className="flex items-center gap-2.5">
            <IconChip><LayoutGrid size={18} aria-hidden /></IconChip>
            <span>
              <span className="block text-[16px] font-bold" style={{ color: INK }}>Social posts</span>
              <span className="block text-[13px]" style={{ color: TEXT2 }}>The posts dashboard. Opens here; nothing loads until you open it.</span>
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

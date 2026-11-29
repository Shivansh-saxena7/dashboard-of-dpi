"use client";
// Admin Home v3 (2026-11-29): a "control room". In 5 seconds: (a) what needs my action, (b) how the team is doing,
// (c) is the system fine. Hero band (greeting, date, one line: on shift / calls / results) -> Needs your action (sticky
// on desktop) | Team today | Lead engine, Visits & bookings, System, Quick links -> Social dashboard (as before).
// Data: only the existing Admin Home hooks (useAdminHome, useAdminToday, useAdminEngine, useAdminSales); no own
// database read, no polling (foreground reload in the hooks + the Refresh button). Colours: only the existing palette
// (Header / lead card / lead detail modal, lib/leadCardLook.ts). English, light only, 44px taps, reduced motion.
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, ArrowRight, CheckCircle2, Gauge, LayoutGrid, RefreshCw, ShieldCheck, Users, Activity, Bell, Briefcase, CalendarClock, Recycle, Inbox } from "lucide-react";
import AdminSocialDashboard from "@/components/AdminSocialDashboard";
import { useAdminHome } from "@/lib/useAdminHome";
import { useAdminToday } from "@/lib/useAdminToday";
import { useAdminEngine } from "@/lib/useAdminEngine";
import { useAdminSales } from "@/lib/useAdminSales";
import { istHeaderDate, istTime, minutesText, type Severity } from "@/lib/adminHome";
import { GOLD, HAIRLINE, INK, MUTED, TEXT2 } from "@/lib/leadCardLook";
import { actionQueue, greeting, teamRows, teamSummary, type TeamSortKey } from "@/lib/adminHomeV3";

const BAND = "bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA] border border-[#D4AF37]/40";
const CARD = "rounded-[22px] border bg-white shadow-[0_4px_20px_rgba(15,23,42,0.06)]";
const EYEBROW = "text-[11px] font-semibold uppercase tracking-[0.2em] text-[#9c7a1f]";
const ACTION = "bg-gradient-to-br from-green-400 to-emerald-600 text-white shadow-[0_8px_20px_rgba(22,163,74,0.30)]";
const TONE: Record<Severity | "mute", { bg: string; ring: string; text: string }> = {
  critical: { bg: "#fff8f5", ring: "#fbd5d5", text: "#b42318" },
  warning: { bg: "#fff3dc", ring: "#fbe3b6", text: "#92400e" },
  info: { bg: "#FBF9F4", ring: "#e6d9bb", text: "#7d6028" },
  ok: { bg: "#e2f7eb", ring: "#c9ecd8", text: "#166534" },
  mute: { bg: "#eef2f7", ring: "#e2e8f0", text: "#475569" }
};

function Appear({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay }}>
      {children}
    </motion.div>
  );
}
const Skeleton = ({ className }: { className: string }) => <div className={`animate-pulse rounded-2xl bg-[#F3ECDA]/60 motion-reduce:animate-none ${className}`} aria-hidden />;
const IconChip = ({ children }: { children: ReactNode }) => (
  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBF9F4]" style={{ color: GOLD, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>{children}</span>
);
function Badge({ tone, children, testId }: { tone: Severity | "mute"; children: ReactNode; testId?: string }) {
  const t = TONE[tone];
  return <span data-testid={testId} data-tone={tone} className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold" style={{ background: t.bg, color: t.text, boxShadow: `inset 0 0 0 1px ${t.ring}` }}>{children}</span>;
}
function Title({ id, icon, children, right }: { id: string; icon: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 id={id} className="flex items-center gap-2 text-[17px] font-bold" style={{ color: INK }}><IconChip>{icon}</IconChip>{children}</h2>
      {right}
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
const delta = (t: number, y: number) => (t === y ? "same as yesterday" : `${t > y ? "▲" : "▼"} ${Math.abs(t - y)} vs yesterday`);

export default function AdminHomeV3({ employeeId = null }: { employeeId?: string | null } = {}) {
  const home = useAdminHome();
  const today = useAdminToday();
  const engine = useAdminEngine(employeeId);
  const sales = useAdminSales();
  const [sort, setSort] = useState<TeamSortKey>("status");
  const [socialOpen, setSocialOpen] = useState(false);
  const now = Date.now();
  const refreshAll = () => {
    home.refresh();
    today.refresh();
    engine.refresh();
    sales.refresh();
  };
  const busy = home.system.loading || home.errors.loading || today.tiles.loading || today.team.loading || engine.engine.loading || sales.sales.loading;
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
  const members = today.team.data?.members ?? [];
  const summary = teamSummary(members);
  const team = useMemo(() => teamRows(members, today.workload.data, sort), [members, today.workload.data, sort]);
  const tiles = today.tiles.data;
  const e = engine.engine.data;
  const hb = home.system.data?.heartbeats ?? [];
  const systemBad = hb.filter((h) => h.severity !== "ok").length + (home.system.data?.backup && home.system.data.backup.severity !== "ok" ? 1 : 0);

  return (
    <div data-testid="admin-home-v3" className="mx-auto w-full max-w-[1500px] space-y-5 px-1 pb-10">
      <Appear>
        <section className={`relative overflow-hidden rounded-[24px] ${BAND} p-5 shadow-[0_4px_20px_rgba(15,23,42,0.06)] lg:p-6`} data-testid="admin3-hero">
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gradient-to-br from-amber-300/40 via-yellow-400/20 to-transparent blur-2xl" aria-hidden />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className={EYEBROW}>{istHeaderDate(now)}</p>
              <h1 className="mt-1 text-[26px] font-bold leading-tight sm:text-[30px]" style={{ color: INK }}>{greeting(now)}</h1>
              <p className="mt-1 text-[14.5px] font-semibold" style={{ color: TEXT2 }} data-testid="admin3-hero-line">
                {tiles ? `${tiles.onShift[0]} on shift · ${tiles.calls[0]} call${tiles.calls[0] === 1 ? "" : "s"} · ${tiles.results[0]} result${tiles.results[0] === 1 ? "" : "s"} saved today` : today.tiles.error ? "Today's numbers are not available" : "Loading today's numbers…"}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {home.updatedAt && <span className="text-[13px]" style={{ color: MUTED }} data-testid="admin3-updated">Updated {istTime(home.updatedAt)}</span>}
              <button type="button" onClick={refreshAll} disabled={busy} data-testid="admin3-refresh" aria-busy={busy}
                className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-bold disabled:opacity-70 ${ACTION}`}>
                <RefreshCw size={16} className={busy ? "animate-spin motion-reduce:animate-none" : ""} aria-hidden /> Refresh
              </button>
            </div>
          </div>
        </section>
      </Appear>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        {/* (a) Needs your action */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <Appear delay={0.05}>
            <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-action-h" data-testid="admin3-action">
              <Title id="admin3-action-h" icon={<Inbox size={18} aria-hidden />} right={allLoaded ? <span className="rounded-full px-2.5 py-0.5 text-[13px] font-bold text-white" style={{ background: INK }} data-testid="admin3-action-count">{rows.length}</span> : null}>
                Needs your action
              </Title>
              <div aria-live="polite" aria-busy={!allLoaded}>
                {!allLoaded ? (
                  <div className="mt-3 space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
                ) : rows.length === 0 ? (
                  <p data-testid="admin3-all-clear" className="mt-3 flex min-h-11 items-center gap-2 rounded-2xl p-3 text-[15px] font-semibold" style={{ background: TONE.ok.bg, color: TONE.ok.text }}>
                    <CheckCircle2 size={18} aria-hidden /> All clear. Nothing needs you right now.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2" data-testid="admin3-action-list">
                    {rows.map((r) => (
                      <li key={r.key}>
                        <Link href={r.href} data-testid={`admin3-action-${r.key}`} data-severity={r.severity}
                          className="flex min-h-14 items-center gap-3 rounded-2xl p-3 transition hover:-translate-y-0.5 motion-reduce:transform-none"
                          style={{ background: TONE[r.severity].bg, boxShadow: `inset 0 0 0 1px ${TONE[r.severity].ring}` }}>
                          <AlertTriangle size={18} style={{ color: TONE[r.severity].text }} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14.5px] font-bold" style={{ color: INK }}>{r.title}</span>
                            <span className="block text-[12.5px]" style={{ color: TEXT2 }}>{r.detail}</span>
                          </span>
                          <ArrowRight size={17} style={{ color: TONE[r.severity].text }} aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {anyFailed && <RetryButton what="some of these checks" onRetry={home.refresh} testId="admin3-action-retry" />}
                {engine.pj.count === null && (
                  <button type="button" onClick={engine.checkPositiveJunk} disabled={engine.pj.loading} data-testid="admin3-check-pj"
                    className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                    {engine.pj.loading ? "Checking…" : engine.pj.error ? "Couldn't check. Try again" : "Check positive-history junk"}
                  </button>
                )}
              </div>
            </section>
          </Appear>

          <Appear delay={0.1} className="mt-5">
            <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-links-h" data-testid="admin3-links">
              <Title id="admin3-links-h" icon={<LayoutGrid size={18} aria-hidden />}>Quick links</Title>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[
                  ["/admin/leads", "Leads", <Briefcase key="i" size={16} aria-hidden />],
                  ["/admin/positive-junk", "Positive junk", <Recycle key="i" size={16} aria-hidden />],
                  ["/admin/performance-report", "Performance report", <Gauge key="i" size={16} aria-hidden />],
                  ["/admin/employees", "Employees", <Users key="i" size={16} aria-hidden />],
                  ["/admin/notifications", "Notifications", <Bell key="i" size={16} aria-hidden />],
                  ["/admin/system-health", "System health", <ShieldCheck key="i" size={16} aria-hidden />]
                ].map(([href, label, icon]) => (
                  <Link key={href as string} href={href as string} data-testid={`admin3-link-${(label as string).toLowerCase().replace(/\s+/g, "-")}`}
                    className="flex min-h-11 items-center gap-2 rounded-xl bg-[#FBF9F4] px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                    <span style={{ color: GOLD }}>{icon}</span>{label}
                  </Link>
                ))}
              </div>
            </section>
          </Appear>
        </div>

        {/* (b) Team today */}
        <Appear delay={0.1}>
          <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-team-h" data-testid="admin3-team">
            <Title id="admin3-team-h" icon={<Users size={18} aria-hidden />} right={today.team.data ? <span className="text-[13px] font-semibold" style={{ color: TEXT2 }} data-testid="admin3-team-summary">{summary.onShift}/{summary.total} on shift · {summary.notStarted} not started</span> : null}>
              Team today
            </Title>
            {today.team.loading && !today.team.data ? (
              <div className="mt-3 space-y-2"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
            ) : today.team.error ? (
              <RetryButton what="the team" onRetry={today.retry.team} testId="admin3-team-retry" />
            ) : (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="text-[13px] font-semibold" style={{ color: TEXT2 }} htmlFor="admin3-sort">Sort</label>
                  <select id="admin3-sort" value={sort} onChange={(ev) => setSort(ev.target.value as TeamSortKey)} data-testid="admin3-sort"
                    className="min-h-11 rounded-xl bg-white px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
                    <option value="status">Needs a look first</option>
                    <option value="name">Name</option>
                    {today.workload.data && <option value="overdue">Late follow-ups</option>}
                    {today.workload.data && <option value="untouched">Untouched leads</option>}
                    {today.workload.data && <option value="leads">Total leads</option>}
                  </select>
                  {!today.workload.data && (
                    <button type="button" onClick={today.loadWorkload} disabled={today.workload.loading} data-testid="admin3-show-workload"
                      className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-bold disabled:opacity-70 ${ACTION}`}>
                      {today.workload.loading ? "Loading workload…" : "Show workload"}
                    </button>
                  )}
                </div>
                {today.workload.error && <RetryButton what="the workload" onRetry={today.retry.workload} testId="admin3-workload-retry" />}
                <ul className="mt-3 divide-y divide-[#e8edf3]" data-testid="admin3-team-list">
                  {team.map((r) => (
                    <li key={r.member.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid={`admin3-member-${r.member.id}`}>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-bold" style={{ color: INK }}>{r.member.name}</span>
                      <Badge tone={r.severity as Severity | "mute"} testId="admin3-member-state">{r.word}{r.member.startedAt ? ` · ${istTime(Date.parse(r.member.startedAt))}` : ""}</Badge>
                      {r.leads !== null && (
                        <span className="flex flex-wrap gap-1.5 text-[12.5px] font-semibold" data-testid="admin3-member-workload">
                          <Badge tone="mute">{r.leads} leads</Badge>
                          <Badge tone={(r.overdue ?? 0) > 0 ? "critical" : "ok"}>{r.overdue} late</Badge>
                          <Badge tone={(r.untouched ?? 0) > 0 ? "warning" : "ok"}>{r.untouched} untouched</Badge>
                        </span>
                      )}
                    </li>
                  ))}
                  {team.length === 0 && <li className="py-3 text-[14px]" style={{ color: TEXT2 }}>No field employees today.</li>}
                </ul>
                <Link href="/admin/work-reports" className="mt-2 inline-flex min-h-11 items-center gap-1 text-[14px] font-semibold" style={{ color: GOLD }}>Work reports <ArrowRight size={15} aria-hidden /></Link>
              </>
            )}
          </section>
        </Appear>

        {/* (c) Engine, visits & bookings, system */}
        <div className="space-y-5 lg:col-span-2 xl:col-span-1">
          <Appear delay={0.15}>
            <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-engine-h" data-testid="admin3-engine">
              <Title id="admin3-engine-h" icon={<Activity size={18} aria-hidden />}>Lead engine today</Title>
              {engine.engine.loading && !e ? (
                <div className="mt-3 grid grid-cols-2 gap-2"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
              ) : engine.engine.error || !e ? (
                <RetryButton what="the lead engine numbers" onRetry={engine.retry} testId="admin3-engine-retry" />
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="rounded-2xl p-3" style={{ background: TONE.warning.bg, boxShadow: `inset 0 0 0 1px ${TONE.warning.ring}` }} data-testid="admin3-recycled">
                      <span className="block text-[24px] font-bold leading-none" style={{ color: TONE.warning.text }}>{e.recycled[0]}</span>
                      <span className="mt-1 block text-[13px] font-semibold" style={{ color: TONE.warning.text }}>Recycled today</span>
                      <span className="block text-[12px]" style={{ color: TEXT2 }}>{delta(e.recycled[0], e.recycled[1])}</span>
                    </div>
                    <div className="rounded-2xl bg-[#FBF9F4] p-3" style={{ boxShadow: "inset 0 0 0 1px #e6d9bb" }} data-testid="admin3-protected">
                      <span className="block text-[24px] font-bold leading-none" style={{ color: INK }}>{e.protections.now}</span>
                      <span className="mt-1 block text-[13px] font-semibold" style={{ color: TEXT2 }}>Given back, protected</span>
                      <span className="block text-[12px]" style={{ color: MUTED }}>{delta(e.protections.now, e.protections.yesterday)}</span>
                    </div>
                    {e.junk && (
                      <div className="col-span-2 rounded-2xl bg-white p-3" style={{ boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }} data-testid="admin3-junk">
                        <span className="text-[14px] font-semibold" style={{ color: INK }}>Junk today: {e.junk.sweep[0]} by the system · {e.junk.admin[0]} by admins</span>
                      </div>
                    )}
                  </div>
                  {e.groups.length > 0 && (
                    <ul className="mt-3 space-y-1" data-testid="admin3-guards">
                      {e.groups.slice(0, 5).map((g) => (
                        <li key={g.key} className="flex min-h-9 items-center justify-between gap-2 text-[13.5px]">
                          <span style={{ color: TEXT2 }}>{g.label}</span>
                          <span className="font-bold" style={{ color: INK }}>{g.today}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          </Appear>

          <Appear delay={0.2}>
            <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-sales-h" data-testid="admin3-sales">
              <Title id="admin3-sales-h" icon={<CalendarClock size={18} aria-hidden />}>Visits &amp; bookings</Title>
              {sales.sales.loading && !sales.sales.data ? (
                <Skeleton className="mt-3 h-14" />
              ) : sales.sales.error || !sales.sales.data ? (
                <RetryButton what="visits and bookings" onRetry={sales.retry.sales} testId="admin3-sales-retry" />
              ) : (
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {[
                    ["Visits today", Object.values(sales.sales.data.visits).reduce((n, v) => n + v[0], 0)],
                    ["Bookings today", sales.sales.data.bookingsToday[0]],
                    ["Bookings this month", sales.sales.data.bookingsMonth[0]]
                  ].map(([label, n]) => (
                    <div key={label as string} className="rounded-2xl bg-[#FBF9F4] p-3 text-center" style={{ boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                      <span className="block text-[20px] font-bold" style={{ color: INK }}>{n}</span>
                      <span className="block text-[12px] font-medium" style={{ color: TEXT2 }}>{label}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </Appear>

          <Appear delay={0.25}>
            <section className={`${CARD} p-5`} style={{ borderColor: HAIRLINE }} aria-labelledby="admin3-system-h" data-testid="admin3-system">
              <Title id="admin3-system-h" icon={<ShieldCheck size={18} aria-hidden />} right={<Link href="/admin/system-health" className="inline-flex min-h-11 items-center text-[14px] font-semibold" style={{ color: GOLD }}>Details ›</Link>}>System</Title>
              {home.system.loading && !home.system.data ? (
                <Skeleton className="mt-3 h-12" />
              ) : home.system.error ? (
                <RetryButton what="the system status" onRetry={home.retry.system} testId="admin3-system-retry" />
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="admin3-system-status">
                  <Badge tone={systemBad === 0 ? "ok" : "warning"}>{systemBad === 0 ? "All jobs on time" : `${systemBad} job${systemBad === 1 ? "" : "s"} late`}</Badge>
                  {home.system.data?.backup && <Badge tone={home.system.data.backup.severity}>Backup {home.system.data.backup.at ? minutesText(Math.round((now - Date.parse(home.system.data.backup.at)) / 60000)) : "never"}</Badge>}
                  {home.errors.data && <Badge tone={home.errors.data.errors > 0 ? "critical" : home.errors.data.warnings > 0 ? "warning" : "ok"}>{home.errors.data.errors} errors · {home.errors.data.warnings} warnings today</Badge>}
                </div>
              )}
            </section>
          </Appear>
        </div>
      </div>

      <section className={`${CARD}`} style={{ borderColor: HAIRLINE }}>
        <button type="button" onClick={() => setSocialOpen((o) => !o)} aria-expanded={socialOpen} aria-controls="admin3-social" data-testid="admin3-social-toggle"
          className="flex min-h-14 w-full items-center justify-between gap-2 px-5 text-left">
          <span>
            <span className="block text-[16px] font-bold" style={{ color: INK }}>Social posts</span>
            <span className="block text-[13px]" style={{ color: TEXT2 }}>The posts dashboard. Opens here; nothing loads until you open it.</span>
          </span>
          <span aria-hidden className={`text-[18px] transition-transform motion-reduce:transition-none ${socialOpen ? "rotate-90" : ""}`} style={{ color: TEXT2 }}>›</span>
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

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { Search, ChevronDown } from "lucide-react";
import { supabase } from "@/lib/supabase";
import DataCard from "./DataCard";
import DataCardV2 from "./DataCardV2";
import { CARD_GRID_CLASS, CARD_LIST_CLASS, useEmployeeCardMode } from "@/lib/employeeCardMode";
import DataDetailModal from "./DataDetailModal";
import QueueBar from "./QueueBar";
import { useListQueue } from "@/lib/useListQueue";
import { dataQueueOrder } from "@/lib/employeeHome";
import { LeadStatus } from "@/lib/getValidNextLeadStatuses";
import { BOARD_STAGES, BoardStage } from "@/lib/leadBoardStageDisplay";
import { consumeRecentlyCalledCardId, scrollToAndHighlightCard } from "@/lib/lastCalledLead";
import { usePendingOutcomeSheet } from "@/lib/usePendingOutcomeSheet";
import { useActiveCallRestore, keepActiveLeadInList } from "@/lib/useActiveCallRestore";
import { readActiveCall } from "@/lib/activeCall";
import ResumeCallStrip from "./ResumeCallStrip";
import { normalizeMobile } from "@/lib/normalizeMobile";
import { istDateStringToRangeStartUTC, istDateStringToRangeEndUTC } from "@/lib/istTime";
import { useGivenLeadContext } from "@/lib/useGivenLeadContext";
import { clearNotesCache } from "@/lib/notesCache";
import { useReassignedJourney } from "@/lib/useReassignedJourney";
import ReassignedJourneySheet from "./ReassignedJourneySheet";
import { useNeedsYourCall } from "@/lib/useNeedsYourCall";
import { useDataPreviousPositive } from "@/lib/useDataPreviousPositive";
import {
  dataFilterByStatus,
  dataStatusOptionText,
  dataStatusOptions,
  effectiveDataStatusFilter,
  readSavedDataStatusFilter,
  saveDataStatusFilter
} from "@/lib/dataStatusFilter";

interface DataListProps {
  employeeId: string;
}

type SortOption = "NEWEST" | "OLDEST";
type DateRangeOption = "ALL" | "THIS_WEEK" | "THIS_MONTH" | "CUSTOM";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

// Same stripped-native-<select> wrapper as LeadList.tsx's own
// FilterSelect — duplicated rather than shared/extracted for now
// (small, stateless, zero-risk to touch either file independently;
// not worth coupling two already-working screens together just to
// dedupe ~15 lines).
function FilterSelect({
  value,
  onChange,
  children,
  className = ""
}: {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select
        value={value}
        onChange={onChange}
        className="appearance-none w-full h-11 sm:h-10 rounded-xl bg-white border border-slate-200 pl-3 pr-8 text-xs font-semibold text-slate-600 outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-300 transition"
      >
        {children}
      </select>
      <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
    </div>
  );
}

// Employee-facing Data view. Previously a flat, unfiltered list with
// no search/sort at all — added Search/Source/Date-range/Sort here to
// match LeadList.tsx's filter bar (Point 3, 2026-08-19 live-production
// review). Deliberately NOT a Project filter: a live check found 0 of
// 341 current DATA rows have `project` populated (100% have `source`)
// — a Project dropdown here would just be a permanently-empty no-op
// control, so it's left out. Board-stage tabs added 2026-09-16 (bug
// fix — DataDetailModal's Move-to-Follow-up/Visit/Booking already
// worked server-side, this list just never grew the tabs to show it).
// Still no SLA-Urgency sort (Data has no SLA deadline).
//
// `.eq("lead_type", "DATA")` here is the other half of the fix that
// also went into LeadList.tsx (`.eq("lead_type", "LEAD")` there) —
// together the two queries partition an employee's current_owner_id
// leads cleanly, with no overlap and no gap between the two tabs.
export default function DataList({ employeeId }: DataListProps) {

  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  // Data-only "Start with next lead" (2026-11-18, Home Phase 3): ?queue=1 walks lib/employeeHome.ts dataQueueOrder
  // through this list's own modal (normal Call and result-save); Skip is local only (lib/useListQueue.ts).
  const [queueRequested, setQueueRequested] = useState(false);
  // E5: came from the new Home (links carry from=home): a "Back to Home" chip.
  const [fromHomeLink, setFromHomeLink] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();

  // Board-stage tabs (2026-09-16 bug fix) — DataDetailModal's Move-to-
  // Follow-up/Visit/Booking actions genuinely worked server-side all
  // along (verified live: board_stage really does update in the DB),
  // but this list never got the corresponding tabs to show a moved
  // lead anywhere — it shipped later than the "no workflow yet" state
  // this file's own top comment still described, and this side was
  // never completed to match. Mirrors LeadList.tsx's identical tabs
  // exactly (same BOARD_STAGES, same filter-first-in-visibleLeads
  // shape) — no History tab, Data has no SLA-breach concept.
  const [activeTab, setActiveTab] = useState<BoardStage>("LEADS");

  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [dateRangeFilter, setDateRangeFilter] = useState<DateRangeOption>("ALL");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("NEWEST");
  // Status filter (2026-11-04): remembered for this browser session, see lib/dataStatusFilter.ts.
  const [statusFilter, setStatusFilter] = useState(() => readSavedDataStatusFilter(employeeId));
  const givenContext = useGivenLeadContext(employeeId);
  // "Previously with" + Journey (2026-11-23): one background call for the whole list, only while its flag is on.
  const journey = useReassignedJourney(employeeId);
  // Redesign card (2026-11-26) only while employee_card_mode allows this person; otherwise the old card, unchanged.
  const cardV2 = useEmployeeCardMode(employeeId);
  const CardComponent = cardV2 ? DataCardV2 : DataCard;
  const [journeyLeadId, setJourneyLeadId] = useState<string | null>(null);
  const openJourney = useCallback((id: string) => setJourneyLeadId(id), []);
  const closeJourney = useCallback(() => setJourneyLeadId(null), []);
  const previousPositive = useDataPreviousPositive(employeeId);
  const needsCall = useNeedsYourCall(employeeId);
  const activeStatusFilter = effectiveDataStatusFilter(statusFilter, givenContext.enabled, needsCall.enabled);

  function chooseStatusFilter(value: string) {
    setStatusFilter(value);
    saveDataStatusFilter(employeeId, value);
  }

  useEffect(() => {
    loadLeads();
  }, [employeeId]);

  // Scroll-to-called-lead (2026-09-16) — same as LeadList.tsx's own,
  // see lib/lastCalledLead.ts for why. Fires once the list has
  // actually rendered (loading -> false).
  useEffect(() => {
    if (loading) return;
    const id = consumeRecentlyCalledCardId();
    if (id) scrollToAndHighlightCard(`data-card-${id}`);
  }, [loading]);

  // Call Quality (2026-10-28) — same as LeadList: back from a call, open
  // that row so its outcome gets logged.
  usePendingOutcomeSheet(loading, leads, setSelectedLeadId);

  // Notification-Call-Action "View Lead" (2026-09-23) — same shape as
  // LeadList.tsx's own identical effect (DATA_ASSIGNED notifications
  // route here via /data?openLead=..., LEAD_* types route to /leads).
  useEffect(() => {
    if (loading) return;
    const openLeadId = searchParams.get("openLead");
    const queueParam = searchParams.get("queue") === "1";
    const fromParam = searchParams.get("from") === "home";
    if (fromParam) {
      setFromHomeLink(true);
    }
    if (queueParam) {
      setQueueRequested(true);
    }
    if (openLeadId) {
      setSelectedLeadId(openLeadId);
    }
    if (openLeadId || queueParam || fromParam) {
      router.replace("/data");
    }
  }, [loading, searchParams, router]);

  // Call-return (2026-11-13): "Loading..." only on the very first load. A background reload (realtime after a Call
  // tap, a saved result, a sweep) keeps the list on screen, so the scroll position never jumps back to the top.
  const loadedOnceRef = useRef(false);

  // Realtime (2026-11-15), same pattern as LeadList.tsx: any change to this employee's own leads or own assignments
  // reloads the list. When one of the employee's assignments ends (is_active false: the sweep or an Admin gave the
  // lead to someone else, or it was junked), its card leaves at once; if that lead is open, the modal closes the way
  // a refused save does (DataDetailModal leadGone). Only reached with an employee id, so only after the login check.
  const selectedLeadIdRef = useRef<string | null>(null);
  selectedLeadIdRef.current = selectedLeadId;
  const [goneLeadId, setGoneLeadId] = useState<string | null>(null);
  useEffect(() => {
    if (!employeeId) return;

    let cancelled = false;

    const existing = supabase.getChannels().find((ch) => ch.topic === `realtime:data-list-${employeeId}`);
    if (existing) {
      supabase.removeChannel(existing);
    }

    const channel = supabase
      .channel(`data-list-${employeeId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "leads", filter: `current_owner_id=eq.${employeeId}` },
        () => {
          if (cancelled) return;
          clearNotesCache();
          loadLeads();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "lead_history", filter: `employee_id=eq.${employeeId}` },
        (payload) => {
          if (cancelled) return;
          clearNotesCache();
          const row = (payload.new || {}) as { lead_id?: string; is_active?: boolean };
          if (row.is_active === false && row.lead_id) {
            const goneId = row.lead_id;
            if (selectedLeadIdRef.current === goneId) {
              // Open right now: the modal shows the message (with anything typed) first, then its onLeadGone drops
              // the card and reloads. Dropping it here would unmount the modal and lose what was typed.
              setGoneLeadId(goneId);
              return;
            }
            setLeads((prev) => prev.filter((l) => l.id !== goneId));
          }
          loadLeads();
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId]);

  const listQueue = useListQueue(
    employeeId,
    "DATA",
    useMemo(() => leads.map((l: { id: string }) => l.id), [leads]),
    setSelectedLeadId
  );
  const queue = listQueue.queue;

  // E4: after a cold restart during a queue call, the call-return flow opens that lead; today's stored queue run
  // comes back at that lead (only when the open lead is the one the active call is about).
  useEffect(() => {
    if (!selectedLeadId || queue) return;
    const entry = readActiveCall(employeeId);
    if (entry && entry.listType === "DATA" && entry.leadId === selectedLeadId) listQueue.resumeFor(selectedLeadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLeadId]);

  useEffect(() => {
    if (!queueRequested || loading) return;
    setQueueRequested(false);
    listQueue.start(dataQueueOrder(leads));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueRequested, loading]);

  async function loadLeads() {
    if (!loadedOnceRef.current) setLoading(true);

    const { data, error } = await supabase
      .from("leads")
      .select(
        `
        id,
        name,
        mobile,
        source,
        status,
        board_stage,
        created_at,
        lead_history!inner (
          id,
          call_count,
          assigned_at,
          first_call_at,
          first_whatsapp_at,
          outcome_at,
          last_activity_at,
          last_call_click_at
        )
      `
      )
      .eq("current_owner_id", employeeId)
      .eq("lead_type", "DATA")
      .eq("lead_history.employee_id", employeeId)
      .eq("lead_history.is_active", true)
      .order("created_at", { ascending: false });

    if (!error && data) {
      setLeads(data);
    }

    loadedOnceRef.current = true;
    setLoading(false);
  }

  const sourceOptions = useMemo(
    () => Array.from(new Set(leads.map((l) => l.source).filter(Boolean))) as string[],
    [leads]
  );

  // Same filter/sort shape as LeadList.tsx's visibleLeads: search on
  // name/mobile (no project — Data rows don't carry one), optional
  // Source filter, a rolling-window Date-range against assigned_at
  // (This Week/This Month are the last 7/30 days, not calendar
  // boundaries — same simplification LeadList already makes), then
  // sort. No SLA-Urgency option here — Data has no sla_deadline.
  const tabCounts = useMemo(() => {
    const counts: Record<BoardStage, number> = { LEADS: 0, FOLLOW_UP: 0, VISIT: 0, BOOKING: 0 };
    leads.forEach((lead) => {
      const stage = (lead.board_stage as BoardStage) || "LEADS";
      counts[stage] = (counts[stage] || 0) + 1;
    });
    return counts;
  }, [leads]);

  // Everything except the status filter, so each option's count is what choosing it would show.
  const filteredLeads = useMemo(() => {

    // Same fix as LeadList.tsx (2026-09-21) — search runs across ALL
    // of this employee's own Data leads, not just the active
    // board-stage tab, so a lead that's progressed to a later stage
    // is still findable from the default tab. Empty-search tab
    // browsing is unchanged.
    let result = searchQuery.trim() ? leads : leads.filter((lead) => (lead.board_stage || "LEADS") === activeTab);

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      // Same mobile-format-mismatch fix as LeadList.tsx (2026-09-24) —
      // see that file's own comment for the full root-cause writeup.
      const qDigits = normalizeMobile(q);
      result = result.filter(
        (lead) =>
          lead.name?.toLowerCase().includes(q) ||
          lead.mobile?.toLowerCase().includes(q) ||
          (qDigits.length > 0 && normalizeMobile(lead.mobile).includes(qDigits))
      );
    }

    if (sourceFilter) {
      result = result.filter((lead) => lead.source === sourceFilter);
    }

    if (dateRangeFilter !== "ALL") {
      const nowMs = Date.now();

      result = result.filter((lead) => {
        const assignedAt = lead.lead_history[0]?.assigned_at;

        if (!assignedAt) return false;

        const assignedMs = new Date(assignedAt).getTime();

        if (dateRangeFilter === "THIS_WEEK") {
          return nowMs - assignedMs <= WEEK_MS;
        }

        if (dateRangeFilter === "THIS_MONTH") {
          return nowMs - assignedMs <= MONTH_MS;
        }

        if (dateRangeFilter === "CUSTOM" && customStart && customEnd) {
          // IST-aware boundaries (2026-10-01 fix) -- see istTime.ts's
          // own comment for why plain `new Date(customStart)` was wrong.
          const startMs = istDateStringToRangeStartUTC(customStart).getTime();
          const endMs = istDateStringToRangeEndUTC(customEnd).getTime();
          return assignedMs >= startMs && assignedMs <= endMs;
        }

        return true;
      });
    }

    return result;

  }, [leads, activeTab, searchQuery, sourceFilter, dateRangeFilter, customStart, customEnd]);

  const statusOptions = useMemo(
    () => dataStatusOptions(filteredLeads, givenContext.enabled, givenContext.byLeadId, needsCall),
    [filteredLeads, givenContext.enabled, givenContext.byLeadId, needsCall]
  );

  // Call-return (2026-11-13): same shared hook as the Leads list (lib/useActiveCallRestore.ts).
  const visibleIdsRef = useRef<string[]>([]);
  const activeCall = useActiveCallRestore({
    listType: "DATA",
    employeeId,
    loading,
    leads,
    getVisibleIds: () => visibleIdsRef.current,
    getListState: () => ({ tab: activeTab, statusFilter, sortBy, searchQuery, sourceFilter }),
    applyListState: (state) => {
      if (BOARD_STAGES.some((t) => t.stage === state.tab)) setActiveTab(state.tab as BoardStage);
      setStatusFilter(state.statusFilter || "");
      if (state.sortBy) setSortBy(state.sortBy as SortOption);
      setSearchQuery(state.searchQuery || "");
      setSourceFilter(state.sourceFilter || "");
    },
    openLead: (id) => setSelectedLeadId(id),
    cardDomId: (id) => `data-card-${id}`
  });

  const visibleLeads = useMemo(() => {
    // The lead being called stays in the list until its result is saved (a call drops it from "New" / "Needs your call").
    const shown = keepActiveLeadInList(dataFilterByStatus(filteredLeads, activeStatusFilter, givenContext.byLeadId, needsCall), leads, activeCall.activeLeadId, (lead) => Boolean(searchQuery.trim()) || (lead.board_stage || "LEADS") === activeTab);
    const result = [...shown].sort((a, b) => {
      const aAssigned = new Date(a.lead_history[0]?.assigned_at || a.created_at).getTime();
      const bAssigned = new Date(b.lead_history[0]?.assigned_at || b.created_at).getTime();
      return sortBy === "OLDEST" ? aAssigned - bAssigned : bAssigned - aAssigned;
    });

    return result;

  }, [filteredLeads, activeStatusFilter, givenContext.byLeadId, needsCall, sortBy, leads, activeCall.activeLeadId, searchQuery, activeTab]);
  visibleIdsRef.current = visibleLeads.map((lead: any) => lead.id);

  // Same fix as LeadList.tsx/app/admin/leads/page.tsx (2026-09-18 perf
  // audit) — DataCard had NO re-render protection at all before this
  // (not even a memo() to defeat), so every DataList state change
  // (search, filter, tab switch) re-rendered every visible card
  // unconditionally. Now paired with DataCard's new memo() wrap: a
  // stable per-card lead object here plus a stable onOpen callback
  // below means an unrelated state change no longer touches cards
  // whose own data hasn't changed.
  const cardLeads = useMemo(
    () =>
      visibleLeads.map((lead: any) => ({
        id: lead.id,
        leadHistoryId: lead.lead_history[0]?.id,
        name: lead.name,
        mobile: lead.mobile,
        source: lead.source,
        status: lead.status,
        board_stage: lead.board_stage,
        call_count: lead.lead_history[0]?.call_count ?? 0,
        // the redesign card shows "Assigned"; the old card ignores this field
        assigned_at: lead.lead_history[0]?.assigned_at ?? null
      })),
    [visibleLeads]
  );

  const handleOpenLead = useCallback((id: string) => setSelectedLeadId(id), []);

  // Optimistic local patch after a successful log_lead_update_atomic
  // call — same idea as LeadList's handleLeadUpdated, no full refetch
  // needed since the RPC already tells us exactly what changed.
  function handleLeadUpdated(leadId: string, updates: { status?: LeadStatus; callCount: number }) {
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead;

        const currentHistory = lead.lead_history[0] ?? {};

        return {
          ...lead,
          status: updates.status ?? lead.status,
          // A saved result takes the lead out of "New" and "Given by admin" at once.
          lead_history: [{ ...currentHistory, call_count: updates.callCount, outcome_at: updates.status ? new Date().toISOString() : currentHistory.outcome_at }]
        };
      })
    );
  }

  // Same idea as LeadList's handleBoardStageChanged. Booking also
  // flips status to CONVERTED locally (log_booking_atomic does this
  // server-side too), matching LeadList's identical handler.
  function handleBoardStageChanged(leadId: string, boardStage: BoardStage) {
    setLeads((prev) =>
      prev.map((lead) =>
        lead.id === leadId
          ? { ...lead, board_stage: boardStage, status: boardStage === "BOOKING" ? "CONVERTED" : lead.status }
          : lead
      )
    );
  }

  if (loading) {
    return (
      <div className="mx-4 mt-6 text-center text-sm text-slate-400">
        Loading your Data...
      </div>
    );
  }

  const selectedLead = leads.find((lead) => lead.id === selectedLeadId);

  return (
    <>
      <ResumeCallStrip employeeId={employeeId} currentList="DATA" openLeadId={selectedLeadId} onResumeHere={(id) => setSelectedLeadId(id)} />
      {fromHomeLink && (
        <div className="mx-4 mt-3 flex">
          <Link
            href="/"
            data-testid="back-to-home"
            className="flex min-h-11 items-center gap-1 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm"
          >
            <span aria-hidden>‹</span> Back to Home
          </Link>
        </div>
      )}
      {queue && !selectedLeadId && (
        <QueueBar
          queue={queue}
          nameOf={(id) => leads.find((l: { id: string; name?: string | null }) => l.id === id)?.name}
          onSkip={listQueue.skip}
          onOpen={listQueue.open}
          onExit={listQueue.exit}
        />
      )}
      {leads.length === 0 ? (
        <div className="flex flex-col items-center justify-center mt-16 text-center px-4">
          <div className="text-5xl mb-3">🗂️</div>
          <h2 className="text-lg font-semibold text-gray-700">No Data assigned to you yet</h2>
          <p className="text-sm text-gray-500 mt-1">
            Data an Admin sends you directly will show up here.
          </p>
        </div>
      ) : (
        <>
          {/* Stays under the sticky Header (h-16) while the list scrolls. */}
          <div className="sticky top-16 z-20 mt-2 space-y-2 border-b border-slate-200/70 bg-white/90 px-4 py-2 backdrop-blur">
            <div className="flex gap-2 overflow-x-auto pb-0.5">
              {BOARD_STAGES.map((tab) => {
                const active = activeTab === tab.stage;

                return (
                  <button
                    key={tab.stage}
                    onClick={() => setActiveTab(tab.stage)}
                    className={`flex items-center gap-1.5 shrink-0 px-3 py-2 rounded-xl text-sm font-bold transition ${
                      active
                        ? "bg-gradient-to-r from-yellow-400 to-amber-500 text-slate-900 shadow-[0_4px_12px_rgba(217,119,6,0.3)]"
                        : "bg-white text-slate-600 border border-slate-200"
                    }`}
                  >
                    <span>{tab.emoji}</span>
                    {tab.label}
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full ${
                        active ? "bg-black/10 text-slate-900" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {tabCounts[tab.stage]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or mobile..."
                className="w-full h-10 rounded-xl bg-white border border-slate-200 pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-amber-200 focus:border-amber-300 transition"
              />
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.05 }}
            className="mx-4 mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
          >
            <FilterSelect value={activeStatusFilter} onChange={(e) => chooseStatusFilter(e.target.value)}>
              {statusOptions.map((option) => (
                <option key={option.value || "ALL"} value={option.value}>{dataStatusOptionText(option)}</option>
              ))}
            </FilterSelect>

            <FilterSelect value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="">All Sources</option>
              {sourceOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </FilterSelect>

            <FilterSelect
              value={dateRangeFilter}
              onChange={(e) => setDateRangeFilter(e.target.value as DateRangeOption)}
            >
              <option value="ALL">Any Time</option>
              <option value="THIS_WEEK">This Week</option>
              <option value="THIS_MONTH">This Month</option>
              <option value="CUSTOM">Custom</option>
            </FilterSelect>

            <FilterSelect value={sortBy} onChange={(e) => setSortBy(e.target.value as SortOption)} className="sm:ml-auto">
              <option value="NEWEST">Newest First</option>
              <option value="OLDEST">Oldest First</option>
            </FilterSelect>

            {dateRangeFilter === "CUSTOM" && (
              <div className="col-span-2 flex gap-2">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="flex-1 h-11 sm:h-10 rounded-xl bg-white border border-slate-200 px-3 text-xs text-slate-600 outline-none appearance-none"
                />
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="flex-1 h-11 sm:h-10 rounded-xl bg-white border border-slate-200 px-3 text-xs text-slate-600 outline-none appearance-none"
                />
              </div>
            )}
          </motion.div>

          {visibleLeads.length === 0 ? (
            <div className="flex flex-col items-center justify-center mt-16 text-center px-4">
              <div className="text-5xl mb-3">🔍</div>
              <h2 className="text-lg font-semibold text-gray-700">No Data matches these filters</h2>
              <p className="text-sm text-gray-500 mt-1">Try clearing the search or filters above.</p>
              {activeStatusFilter && (
                <button onClick={() => chooseStatusFilter("")} className="mt-3 min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700">
                  Show all statuses
                </button>
              )}
            </div>
          ) : (
            <div data-testid={cardV2 ? "card-list" : undefined} className={cardV2 ? `${CARD_LIST_CLASS} ${CARD_GRID_CLASS}${queue ? " lg:pb-40" : ""}` : CARD_LIST_CLASS}>
              {cardLeads.map((cardLead, index) => (
                <CardComponent
                  key={cardLead.id}
                  index={index}
                  onOpen={handleOpenLead}
                  lead={cardLead}
                  previouslyWith={journey.tags.has(cardLead.id) ? journey.tags.get(cardLead.id)?.previously_with ?? null : undefined}
                  onJourney={journey.tags.has(cardLead.id) ? openJourney : undefined}
                />
              ))}
            </div>
          )}
        </>
      )}

      {journeyLeadId && <ReassignedJourneySheet leadId={journeyLeadId} onClose={closeJourney} />}

      {/* A link to a record that is no longer this employee's (2026-12-03): say so instead of a blank screen. */}
      {selectedLeadId && !loading && !selectedLead && !queue && (
        <div className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3" role="status" data-testid="stale-lead">
          <p className="text-sm font-semibold text-amber-900">This lead is no longer assigned to you.</p>
          <button type="button" onClick={() => setSelectedLeadId(null)} className="min-h-11 rounded-xl bg-white px-4 text-sm font-bold text-slate-800 shadow-sm" data-testid="stale-lead-go">
            Go to my data
          </button>
        </div>
      )}

      {selectedLead && (
        <DataDetailModal
          // E4: a different lead (queue Next / Skip, Resume here) gets a fresh sheet, so nothing typed carries over.
          key={selectedLead.id}
          onQueueSkip={queue && queue.ids[queue.index] === selectedLead.id ? listQueue.skip : undefined}
          givenContext={givenContext.byLeadId.get(selectedLead.id) ?? null}
          previousPositive={previousPositive.get(selectedLead.id) ?? null}
          lead={{
            id: selectedLead.id,
            leadHistoryId: selectedLead.lead_history[0]?.id,
            name: selectedLead.name,
            mobile: selectedLead.mobile,
            status: selectedLead.status,
            boardStage: (selectedLead.board_stage as BoardStage) || "LEADS",
            callCount: selectedLead.lead_history[0]?.call_count ?? 0
          }}
          onClose={() => {
            // Queue: closed right after a saved result -> no auto-open, the bar moves on.
            listQueue.onClosed();
            setSelectedLeadId(null);
          }}
          onUpdated={(updates) => {
            handleLeadUpdated(selectedLead.id, updates);
            givenContext.refresh();
            // Queue: a saved result moves on to the next lead.
            listQueue.onSaved(selectedLead.id);
          }}
          onBoardStageChanged={(stage) => handleBoardStageChanged(selectedLead.id, stage)}
          leadGone={goneLeadId === selectedLead.id}
          onLeadGone={() => {
            // Given to someone else while the card was open (2026-11-15): drop the card now, then reload the list.
            const goneId = selectedLead.id;
            setSelectedLeadId(null);
            setGoneLeadId(null);
            setLeads((prev) => prev.filter((l) => l.id !== goneId));
            loadLeads();
          }}
        />
      )}
    </>
  );
}

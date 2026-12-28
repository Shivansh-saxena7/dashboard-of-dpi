"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { Search, ChevronDown } from "lucide-react";
import { supabase } from "@/lib/supabase";
import LeadCard from "./LeadCard";
import ScrollHintRow from "./ScrollHintRow";
import { FB_CHEVRON, FB_CHIP, FB_CHIP_TAP, FB_GRID, FB_INPUT, FB_PANEL, FB_SEARCH, FB_SEARCH_ICON, FB_SELECT, fbTab, fbTabCount, fbToggle } from "./leadCardSkin";
import LeadCardV2 from "./LeadCardV2";
import { CARD_GRID_CLASS, CARD_LIST_CLASS, useEmployeeCardMode } from "@/lib/employeeCardMode";
import LeadDetailModal from "./LeadDetailModal";
import AddPersonalLeadModal from "./AddPersonalLeadModal";
import QuickDialModal from "./QuickDialModal";
import SLABreachHistoryCard from "./SLABreachHistoryCard";
import { LeadStatus, EMPLOYEE_SELECTABLE_STATUSES } from "@/lib/getValidNextLeadStatuses";
import { getRecycleCutoff } from "@/lib/calculateSLAStatus";
import { normalizeMobile } from "@/lib/normalizeMobile";
import { consumeRecentlyCalledCardId, scrollToAndHighlightCard, consumeQuickDialNumber } from "@/lib/lastCalledLead";
import { usePendingOutcomeSheet } from "@/lib/usePendingOutcomeSheet";
import { useActiveCallRestore, keepActiveLeadInList } from "@/lib/useActiveCallRestore";
import { readActiveCall } from "@/lib/activeCall";
import ResumeCallStrip from "./ResumeCallStrip";
import { LEAD_STATUS_DISPLAY } from "@/lib/leadStatusDisplay";
import { BOARD_STAGES, BoardStage } from "@/lib/leadBoardStageDisplay";
import { istDateStringToRangeStartUTC, istDateStringToRangeEndUTC } from "@/lib/istTime";
import { useLeadSiblings } from "@/lib/useLeadSiblings";
import { leadOrigin, LeadOrigin } from "@/lib/recycleReasonDisplay";
import { useWorkingCalendar } from "@/lib/useWorkingCalendar";
import type { WorkingCalendar } from "@/lib/workingCalendar";
import { LEAD_PRIORITY_DISPLAY, LeadPriority } from "@/lib/leadPriorityDisplay";
import { isUntouchedInCurrentAssignment } from "@/lib/newLeadFilter";
import { recyclingTomorrowCutoffFor as sharedRecyclingTomorrowCutoffFor, stageCounts, tabFromParam, homeFilterFromParam, homeFilterLeads, HOME_FILTER_LABELS, type HomeFilter, queueOrder } from "@/lib/employeeHome";
import { useListQueue } from "@/lib/useListQueue";
import QueueBar from "./QueueBar";
import { useTodayReminders } from "@/lib/todayReminders";
import { extraFilterFromParam, extraFilterLeads, EXTRA_FILTER_LABELS, type ExtraFilter } from "@/lib/leadListFilters";
import { withoutInactivitySkips } from "@/lib/inactivityLate";
import { useRemindedLeads } from "@/lib/useRemindedLeads";
import { changedLeadId, clockMark, earliestMark, leadsToReadAfterReconnect, LIST_FULL_RELOAD_MS, LIST_PATCH_MAX_IDS, keepList, patchList, readStampPages, reconnectNeedsFullRead, syncedAtOnLeave, takeKeptList, trackHiddenSince, type ClockMark } from "@/lib/listPatch";
import { clearKeptListsOnSignOut } from "@/lib/keptListsSignOut";
import { useGivenLeadContext } from "@/lib/useGivenLeadContext";
import { clearNotesCache } from "@/lib/notesCache";
import { useReassignedJourney } from "@/lib/useReassignedJourney";
import ReassignedJourneySheet from "./ReassignedJourneySheet";
import { GIVEN_BY_ADMIN_FILTER, givenFilterCount, givenFilterLeads } from "@/lib/givenLeadContext";
import { NEEDS_CALL_FILTER, needsCallFilterLeads, needsCallOptionText } from "@/lib/needsYourCall";
import { useNeedsYourCall } from "@/lib/useNeedsYourCall";

interface LeadListProps {
  employeeId: string;
}

type ActiveTab = BoardStage | "HISTORY";
type SortOption = "NEWEST" | "OLDEST" | "SLA_URGENCY" | "FRESH_FIRST";
type DateRangeOption = "ALL" | "THIS_WEEK" | "THIS_MONTH" | "CUSTOM";

const SLA_RECHECK_INTERVAL_MS = 30000;
const REALTIME_RELOAD_DEBOUNCE_MS = 800;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

// Custom-styled wrapper around a native <select> — appearance-none +
// an overlaid chevron, rather than a fully custom listbox. Native
// <select> still opens the OS picker on mobile (the best mobile
// filter UX there is), this just strips the default flat browser
// chrome so it matches the rest of the design system.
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
        className={FB_SELECT}
      >
        {children}
      </select>
      <ChevronDown size={14} className={FB_CHEVRON} />
    </div>
  );
}

// Employee-facing lead list — "Always shows New" is enforced simply
// by what this query does NOT touch: it never selects from
// lead_history beyond the caller's own single active row (via
// !inner + is_active=true), never exposes recycle_count to any
// visual element, and never joins lead_notes from a prior owner
// (impossible anyway — lead_notes RLS only returns each employee's
// own authored rows). There is no "recycled" badge to accidentally
// render because the query simply has no path to that data.
//
// .eq("lead_type", "LEAD") is what keeps Data (see app/data/page.tsx
// + components/DataList.tsx, its own separate view) from leaking in
// here — this board's SLA countdown/board-stage UI would be actively
// confusing on a Data row, which has neither.
//
// The 5th tab (History) is a different data source entirely —
// employee_sla_breach_history (a security_invoker view over
// lead_history) rather than `leads`. The view's name still says
// "sla_breach" (renaming the DB object was judged riskier than the
// value it'd add — grants/security_invoker would need to be
// re-verified for no real benefit), but its WHERE clause now covers
// every ended_reason, not just SLA_BREACHED, so the tab itself
// covers any way a lead has left this employee's hands (SLA
// recycling or a Team Leader's manual reassignment). It's
// deliberately queried with NO employee_id filter here: the view's
// own RLS passthrough is what scopes it to "my rows only," not app
// code. Adding a redundant .eq("employee_id", ...) here would blur
// that — the guarantee lives entirely in the database, and the
// query is written to make that visible rather than implying app
// code is doing the real work.
//
// Search/filter/sort apply uniformly across the 4 board tabs (the
// Lead Board spec named Follow-up/Visit/Booking specifically, but
// one reusable bar is simpler than three separate ones and strictly
// more capable, never less, for the Leads tab too) — they're hidden
// entirely on the History tab, since there's no project/source/
// name on that data to filter or search by.
//
// Mobile-first throughout (~95% of real usage): tabs scroll
// horizontally, filters collapse to a 2-column grid below `sm`
// rather than wrapping unpredictably, every tap target is
// comfortably sized.
// Recycling Tomorrow cutoff for a loaded lead (null = not in the filter).
// Same lead shape the Recycling Soon filter builds for getRecycleCutoff.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// Shared with the employee Home tiles (lib/employeeHome.ts) so the Home number and this list agree.
function recyclingTomorrowCutoffFor(lead: any, workingCalendar: WorkingCalendar | null): Date | null {
  return sharedRecyclingTomorrowCutoffFor(lead, workingCalendar);
}

export default function LeadList({ employeeId }: LeadListProps) {

  const [leads, setLeads] = useState<any[]>([]);
  const [slaBreachHistory, setSlaBreachHistory] = useState<any[]>([]);
  // History rows are read only while the History tab is open (2026-12-18, egress); the tab's number comes from a count.
  const [historyCount, setHistoryCount] = useState(0);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(new Date());
  // Working calendar (Step 4) — same one LeadCard and the sweep use.
  const workingCalendar = useWorkingCalendar();
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();

  // 2026-08-27 perf pass — one stable reference passed to every
  // LeadCard, instead of a fresh inline arrow per card per render
  // (`onOpen={() => setSelectedLeadId(lead.id)}`), which is what
  // actually lets LeadCard's own React.memo wrap skip re-rendering
  // cards unaffected by a search/filter/sort change.
  const handleOpenLead = useCallback((id: string) => setSelectedLeadId(id), []);

  const [activeTab, setActiveTab] = useState<ActiveTab>("LEADS");
  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateRangeFilter, setDateRangeFilter] = useState<DateRangeOption>("ALL");
  const [recyclingSoonFilter, setRecyclingSoonFilter] = useState(false);
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("NEWEST");
  // Personal-lead self-add (2026-09-23) — Personal Only filter reuses
  // the exact tab-bypass mechanism search/statusFilter already
  // established: with it on, personal leads show across every
  // board-stage tab instead of only whichever one they happen to
  // currently sit in, same reasoning as those two.
  const [personalOnlyFilter, setPersonalOnlyFilter] = useState(false);
  // Origin / Priority filters (2026-10-05) — origin comes from the active
  // assignment's recycle_reason; priority is the existing leads.priority.
  // Recycling Tomorrow (2026-10-05): worth-saving leads whose recycle
  // cutoff is within 24h, any stage, soonest first. See lib/recyclingTomorrow.ts.
  const [recyclingTomorrowFilter, setRecyclingTomorrowFilter] = useState(false);
  // Employee Home Needs attention (2026-11-18): ?filter=followup-overdue / reminders-today / visits-today, the same
  // predicates as the Home numbers (lib/employeeHome.ts). Shown as a "From Home" chip; tap to clear.
  const [homeFilter, setHomeFilter] = useState<HomeFilter | null>(null);
  // WhatsApp message links (2026-12-03): ?filter=reminder-overdue / no-activity / not-called-again (lib/leadListFilters.ts).
  const [extraFilter, setExtraFilter] = useState<ExtraFilter | null>(null);
  // "Start with next lead" (2026-11-18, Home Phase 3): ?queue=1 walks the queue (lib/employeeHome.ts queueOrder, the
  // same order as the Home's Up next) through this list's own modal: Call and result-save are the normal ones; after a
  // saved result the next lead opens; with the modal closed a bar offers Skip / Open / Exit. Skip is kept in this tab's
  // sessionStorage only (nothing is written to the database).
  const [queueRequested, setQueueRequested] = useState(false);
  // E5: came from the new Home (links carry from=home): a "Back to Home" chip.
  const [fromHomeLink, setFromHomeLink] = useState(false);

  const todayReminders = useTodayReminders(employeeId, homeFilter === "reminders-today" || homeFilter === "reminders-missed" || queueRequested);
  const extraReminders = useTodayReminders(employeeId, extraFilter === "reminder-overdue" || extraFilter === "no-activity");
  const remindedLeads = useRemindedLeads(employeeId, extraFilter === "reminder-overdue" || extraFilter === "no-activity");
  const [originFilter, setOriginFilter] = useState<"" | LeadOrigin>("");
  const [priorityFilter, setPriorityFilter] = useState<"" | LeadPriority>("");
  const [addPersonalLeadOpen, setAddPersonalLeadOpen] = useState(false);
  const [addPersonalLeadInitialMobile, setAddPersonalLeadInitialMobile] = useState<string | undefined>(undefined);
  // Quick Dial (2026-09-23) — quickDialOpen is the "enter a number,
  // tap Call" step; quickDialPromptMobile is the separate "Add as
  // Personal Lead?" Yes/No step that appears after returning from the
  // call (see the visibilitychange effect below) — two different UI
  // moments, deliberately two different pieces of state rather than
  // one overloaded flag.
  const [quickDialOpen, setQuickDialOpen] = useState(false);
  const [quickDialPromptMobile, setQuickDialPromptMobile] = useState<string | null>(null);

  // Same stable-reference reasoning as handleOpenLead above — passed
  // to every LeadCard's new Quick Dial icon, takes no per-card
  // argument (Quick Dial dials an arbitrary NEW number, not anything
  // about the card that triggered it), so this is just a plain
  // no-arg opener.
  const handleQuickDial = useCallback(() => setQuickDialOpen(true), []);

  useEffect(() => {
    // Egress Cut 4 (2026-12-27): back on this page soon after leaving it = the kept list at once, then the light read.
    clearKeptListsOnSignOut();
    const kept = takeKeptList(`LEAD:${employeeId}`, clockMark());
    if (kept) {
      leadsRef.current = kept.rows;
      setLeads(kept.rows);
      lastFullLoadRef.current = kept.fullAt;
      loadedOnceRef.current = true;
      setLoading(false);
      void syncAfterShortReconnect();
    } else {
      loadLeads();
    }
    loadHistoryCount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId]);

  // The History tab reads its rows each time it is opened.
  const historyTabOpenRef = useRef(false);
  historyTabOpenRef.current = activeTab === "HISTORY";
  useEffect(() => {
    if (activeTab === "HISTORY") loadSlaBreachHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, employeeId]);

  // Scroll-to-called-lead (2026-09-16) — fires once the list has
  // actually rendered (loading -> false), not on the mount effect
  // above directly, since the card needs to exist in the DOM for
  // getElementById to find it. One-time consume — see
  // lib/lastCalledLead.ts's own comment for why this exists and why
  // it's ID-based rather than a raw scroll-position restore.
  useEffect(() => {
    if (loading) return;
    const id = consumeRecentlyCalledCardId();
    if (id) scrollToAndHighlightCard(`lead-card-${id}`);
  }, [loading]);

  // Call Quality (2026-10-28) — back from a call: open that lead so its
  // outcome gets logged. See lib/usePendingOutcomeSheet.ts.
  usePendingOutcomeSheet(loading, leads, setSelectedLeadId);

  // Notification-Call-Action "View Lead" (2026-09-23) — same
  // auto-open-after-landing shape as handlePersonalLeadCreated above,
  // reused rather than a new pattern: gated on `loading` for the
  // identical reason the scroll-restore effect above is — leads state
  // needs to actually contain this lead before selectedLead (a plain
  // leads.find(...)) can resolve it. router.replace (not push) strips
  // the query param once consumed, so refreshing the page afterward
  // doesn't keep re-opening the same modal.
  useEffect(() => {
    if (loading) return;
    const openLeadId = searchParams.get("openLead");
    // ?filter=recycling-tomorrow — the focus-reminder toast's "Open
    // Recycling Tomorrow" button (2026-10-05).
    const filterParam = searchParams.get("filter");
    const fromParam = searchParams.get("from") === "home";
    if (fromParam) {
      setFromHomeLink(true);
    }
    if (filterParam === "recycling-tomorrow") {
      setRecyclingTomorrowFilter(true);
    }
    // Employee Home tiles (2026-11-18): ?filter=new is the Status = New filter, ?tab= opens one board tab.
    if (filterParam === "new") {
      setStatusFilter("NEW");
    }
    // Home "Given to you" (E6): the existing Given by admin filter.
    if (filterParam === "given") {
      setStatusFilter(GIVEN_BY_ADMIN_FILTER);
    }
    const homeFilterParam = homeFilterFromParam(filterParam);
    if (homeFilterParam) {
      setHomeFilter(homeFilterParam);
    }
    const extraFilterParam = extraFilterFromParam(filterParam);
    if (extraFilterParam) {
      setExtraFilter(extraFilterParam);
    }
    const queueParam = searchParams.get("queue") === "1";
    if (queueParam) {
      setQueueRequested(true);
    }
    const tabParam = tabFromParam(searchParams.get("tab"));
    if (tabParam) {
      setActiveTab(tabParam);
    }
    if (openLeadId) {
      setSelectedLeadId(openLeadId);
    }
    if (openLeadId || filterParam || tabParam || queueParam || fromParam) {
      router.replace("/leads");
    }
  }, [loading, searchParams, router]);

  // Quick Dial (2026-09-23) — genuinely new trigger, not a reuse of
  // the scroll-restore effect above (confirmed that one doesn't use
  // visibilitychange at all — see lib/lastCalledLead.ts's own comment
  // on this exact distinction). Fires every time the tab regains
  // visibility for any reason (switching back from another app,
  // alt-tabbing, not specifically "returning from a phone call" —
  // there's no web API that could tell the difference), but
  // consumeQuickDialNumber only ever returns non-null within 10
  // minutes of an actual Quick Dial Call tap, so an unrelated
  // visibility change is already a silent no-op the rest of the time.
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== "visible") return;
      const mobile = consumeQuickDialNumber();
      if (mobile) setQuickDialPromptMobile(mobile);
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  // Realtime — same proven pattern already used by Header.tsx
  // (notification bell) and SessionGuard.tsx (live deactivation),
  // extended here so this screen itself live-updates too: a new
  // assignment, a Coordinator's Verify/Deny, a recycle-away, a Snooze
  // lapsing — none of these should need a manual page refresh to
  // show up. Two tables are watched (not just `leads`) because a
  // Coordinator's Verify/Deny writes to `lead_history` (paused_until,
  // pause_reason, pause_verified_by) without necessarily touching
  // `leads` beyond board_stage — either table changing means this
  // employee's view is stale. A full refetch (not a partial-payload
  // patch) is deliberate: the realtime payload is the raw changed
  // row only, missing the joins (assigned_by name, etc.) the list
  // actually renders — same reasoning recycle-stale-leads and every
  // other consumer of this data already has to re-derive it via a
  // real query, not reconstruct it from a bare row.
  useEffect(() => {
    if (!employeeId) return;

    let cancelled = false;

    const existing = supabase.getChannels().find((ch) => ch.topic === `realtime:lead-list-${employeeId}`);
    if (existing) {
      supabase.removeChannel(existing);
    }

    // Egress (2026-12-07): one save fires a leads event AND a lead_history event (often more), and each used to reload
    // the whole list. Events now merge: one reload per burst, REALTIME_RELOAD_DEBOUNCE_MS after the last event (the
    // breach history only when a lead_history event was in the burst).
    // Egress (2026-12-23): a burst now reads again only the leads its events name (lib/listPatch.ts, same as the Data
    // list since 18 Dec). The whole list is still reloaded when a lead is not named, when a burst is large, after a
    // reconnect (events may have been missed) and on the first event LIST_FULL_RELOAD_MS (2 h) after the last full read.
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let breachPending = false;
    const changed = new Set<string>();
    let wholeList = false;
    let joinedOnce = false;
    let lostAt: ClockMark | null = null; // when the channel stopped listening (phone clocks)
    const scheduleReload = (breach: boolean, id: string | null) => {
      if (cancelled) return;
      clearNotesCache(); // a change on this employee's leads: no cached notes may be shown stale

      if (breach) breachPending = true;
      if (id) changed.add(id);
      else wholeList = true;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        if (cancelled) return;
        const ids = [...changed];
        const full = wholeList || ids.length > LIST_PATCH_MAX_IDS || Date.now() - lastFullLoadRef.current > LIST_FULL_RELOAD_MS;
        changed.clear();
        wholeList = false;
        if (full) void loadLeads();
        else if (ids.length > 0) void loadChangedLeads(ids);
        if (breachPending) {
          breachPending = false;
          if (historyTabOpenRef.current) loadSlaBreachHistory();
          else loadHistoryCount();
        }
      }, REALTIME_RELOAD_DEBOUNCE_MS);
    };

    const channel = supabase
      .channel(`lead-list-${employeeId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "leads", filter: `current_owner_id=eq.${employeeId}` },
        (payload) => scheduleReload(false, changedLeadId("leads", payload))
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "lead_history", filter: `employee_id=eq.${employeeId}` },
        (payload) => scheduleReload(true, changedLeadId("lead_history", payload))
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status !== "SUBSCRIBED") {
          if (joinedOnce && !lostAt) lostAt = clockMark();
          return;
        }
        if (joinedOnce) {
          // Egress (2026-12-26): back after a short break = light read of what changed; a break of 15 min or more,
          // or one that cannot be measured, = the whole list as before.
          const since = earliestMark(lostAt, hiddenAtRef.current);
          lostAt = null;
          if (reconnectNeedsFullRead(since, clockMark())) scheduleReload(false, null);
          else void syncAfterShortReconnect();
        }
        joinedOnce = true;
      });

    return () => {
      cancelled = true;
      keepList(
        `LEAD:${employeeId}`,
        leadsRef.current,
        syncedAtOnLeave(
          { joined: joinedOnce, loaded: loadedOnceRef.current, pending: !!reloadTimer || changed.size > 0 || wholeList, readsRunning: readsRunningRef.current, lostAt, hiddenAt: hiddenAtRef.current },
          clockMark()
        ),
        lastFullLoadRef.current
      );
      if (reloadTimer) clearTimeout(reloadTimer);
      supabase.removeChannel(channel);
    };
  }, [employeeId]);

  // Single shared clock for all cards' SLA countdowns, rather than
  // each LeadCard running its own interval.
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), SLA_RECHECK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  // Call-return (2026-11-13): "Loading..." only on the very first load. A background reload (realtime after a Call
  // tap, a saved result, a sweep) keeps the list on screen, so the scroll position never jumps back to the top.
  const loadedOnceRef = useRef(false);

  // The list's own read: the whole list, or only some of its leads.
  function leadsQuery() {
    return supabase
      .from("leads")
      .select(
        `
        id,
        name,
        mobile,
        project,
        source,
        catcher_name,
        status,
        priority,
        board_stage,
        sla_deadline,
        recycle_count,
        created_at,
        is_personal_lead,
        lead_history!inner (
          id,
          call_count,
          outcome_at,
          assigned_at,
          first_call_at,
          first_whatsapp_at,
          assigned_by_type,
          reassign_note,
          recycle_reason,
          recycled_from_status,
          recycled_from_stage,
          last_activity_at,
          last_call_click_at,
          paused_until,
          pause_reason,
          pause_note,
          pause_verified_at,
          assigned_by:employees!lead_history_assigned_by_employee_id_fkey(name),
          pause_verified_by:employees!lead_history_pause_verified_by_fkey(name)
        )
      `
      )
      .eq("current_owner_id", employeeId)
      .eq("lead_type", "LEAD")
      .eq("lead_history.employee_id", employeeId)
      .eq("lead_history.is_active", true);
  }

  // Reads run one after the other, so an older answer never lands on top of a newer one. A read stuck on a bad network
  // holds the next one for 10 seconds at most.
  const readChainRef = useRef<Promise<void>>(Promise.resolve());
  const lastFullLoadRef = useRef(0);
  const readsRunningRef = useRef(0);
  function inOrder(read: () => Promise<void>): Promise<void> {
    readsRunningRef.current += 1;
    const next = readChainRef.current.then(read, read).finally(() => {
      readsRunningRef.current -= 1;
    });
    readChainRef.current = Promise.race([next.catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    return next;
  }

  function loadLeads() {
    if (!loadedOnceRef.current) setLoading(true);

    return inOrder(async () => {
      const { data, error } = await leadsQuery().order("created_at", { ascending: false });

      if (!error && data) {
        setLeads(data);
        lastFullLoadRef.current = Date.now();
      }

      loadedOnceRef.current = true;
      setLoading(false);
    });
  }

  function loadChangedLeads(ids: string[]) {
    return inOrder(async () => {
      const { data, error } = await leadsQuery().in("id", ids).limit(LIST_PATCH_MAX_IDS);
      if (error || !data) {
        lastFullLoadRef.current = 0; // not read: the next event reloads the whole list
        return;
      }
      setLeads((prev) => patchList(prev, ids, data));
    });
  }

  // Egress (2026-12-26): after a short realtime break, ids and a few fields (short column names) instead of the whole
  // list; only the leads that differ are read again. No answer or anything unclear = the whole list.
  const leadsRef = useRef(leads);
  leadsRef.current = leads;
  const hiddenAtRef = useRef<ClockMark | null>(null);
  useEffect(() => trackHiddenSince(hiddenAtRef), []);
  function stampQuery() {
    return supabase
      .from("leads")
      .select("i:id, s:status, b:board_stage, lead_history!inner(a:last_activity_at, c:call_count, p:paused_until, v:pause_verified_at, h:id)")
      .eq("current_owner_id", employeeId)
      .eq("lead_type", "LEAD")
      .eq("lead_history.employee_id", employeeId)
      .eq("lead_history.is_active", true);
  }
  function syncAfterShortReconnect() {
    return inOrder(async () => {
      const stamps = await readStampPages((from, to) => stampQuery().order("id").range(from, to));
      const ids = stamps === null ? null : leadsToReadAfterReconnect(leadsRef.current, stamps);
      if (ids === null) void loadLeads();
      else if (ids.length > 0) void loadChangedLeads(ids);
    });
  }

  // Auto-open after Personal Lead creation (2026-09-23) — awaits the
  // refetch first so `leads` state actually contains the new row
  // before selecting it; selectedLead below is a plain derived
  // `leads.find(...)`, so this ordering is what makes LeadDetailModal
  // resolve correctly on the very next render instead of finding
  // nothing. Reuses the exact same detail modal/log_lead_update_atomic
  // flow every other lead already uses — no new status-setting UI.
  async function handlePersonalLeadCreated(leadId: string) {
    await loadLeads();
    setSelectedLeadId(leadId);
  }

  // Same rows as employee_sla_breach_history (ended assignments of this employee), counted without reading them. The
  // list below shows at most 1000 rows, so the number stops there too, as before.
  async function loadHistoryCount() {
    const { count, error } = await supabase
      .from("lead_history")
      .select("id", { count: "exact", head: true })
      .eq("employee_id", employeeId)
      .eq("is_active", false)
      .not("ended_reason", "is", null);

    if (!error && typeof count === "number") setHistoryCount(Math.min(count, 1000));
  }

  async function loadSlaBreachHistory() {
    // Explicit employee_id filter — the view itself has none, and for
    // a team_leader, lead_history's RLS scope is "my whole team," not
    // "just me" (lead_history_team_leader_select), so without this the
    // view silently widens to the team for a team_leader session and
    // this "my own History" tab leaks teammates' ended rows in with
    // blank name/project (lead_project_source's own, stricter
    // ownership check then correctly refuses to reveal a lead the
    // viewer never personally owned).
    const { data, error } = await supabase
      .from("employee_sla_breach_history")
      .select("lead_history_id, assigned_at, ended_reason, reassign_note, project, source, name, mobile_last4")
      .eq("employee_id", employeeId)
      .order("assigned_at", { ascending: false });

    if (!error && data) {
      setSlaBreachHistory(data);
      setHistoryCount(data.length);
    }
    setHistoryLoaded(true);
  }

  // Optimistic local patch after a successful log_lead_update_atomic
  // call — no full refetch needed, since the RPC already tells us
  // exactly what changed.
  function handleLeadUpdated(leadId: string, updates: { status?: LeadStatus; callCount: number }) {
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead;

        const currentHistory = lead.lead_history[0] ?? {};

        return {
          ...lead,
          status: updates.status ?? lead.status,
          lead_history: [
            {
              ...currentHistory,
              call_count: updates.callCount,
              outcome_at: updates.status ? new Date().toISOString() : currentHistory.outcome_at
            }
          ]
        };
      })
    );
  }

  // Same optimistic-patch idea for board moves. Booking also flips
  // status to CONVERTED locally (log_booking_atomic does this
  // server-side too), so the status badge/terminal-state UI updates
  // immediately without a refetch.
  function handleBoardStageChanged(leadId: string, boardStage: BoardStage) {
    setLeads((prev) =>
      prev.map((lead) =>
        lead.id === leadId
          ? {
              ...lead,
              board_stage: boardStage,
              status: boardStage === "BOOKING" ? "CONVERTED" : lead.status
            }
          : lead
      )
    );
  }

  // Optimistic local patch after a successful snooze_lead_atomic /
  // cancel_snooze_atomic call — same idea as handleLeadUpdated/
  // handleBoardStageChanged, no full refetch needed since the caller
  // already knows exactly what changed.
  function handlePauseChanged(
    leadId: string,
    pause: { pausedUntil: string | null; pauseReason: string | null; pauseNote: string | null }
  ) {
    setLeads((prev) =>
      prev.map((lead) => {
        if (lead.id !== leadId) return lead;

        const currentHistory = lead.lead_history[0] ?? {};

        return {
          ...lead,
          lead_history: [
            {
              ...currentHistory,
              paused_until: pause.pausedUntil,
              pause_reason: pause.pauseReason,
              pause_note: pause.pauseNote,
              // Both callers (snooze_lead_atomic / cancel_snooze_atomic)
              // always result in a state with no verify-stamp — a fresh
              // Snooze clears it server-side, cancelling clears the
              // pause entirely. Kept in sync here so a stale VISIT_LOCK
              // verifier name never lingers into a new pause state.
              pause_verified_by: null,
              pause_verified_at: null
            }
          ]
        };
      })
    );
  }

  const givenContext = useGivenLeadContext(employeeId);
  // "Previously with" + Journey (2026-11-23): one background call for the whole list, only while its flag is on.
  const journey = useReassignedJourney(employeeId);
  // Redesign card (2026-11-26) only while employee_card_mode allows this person; otherwise the old card, unchanged.
  const cardV2 = useEmployeeCardMode(employeeId);
  const CardComponent = cardV2 ? LeadCardV2 : LeadCard;
  const [journeyLeadId, setJourneyLeadId] = useState<string | null>(null);
  const openJourney = useCallback((id: string) => setJourneyLeadId(id), []);
  const closeJourney = useCallback(() => setJourneyLeadId(null), []);
  const needsCall = useNeedsYourCall(employeeId);

  // The feature went off while this filter was selected: back to all statuses, not an empty list.
  useEffect(() => {
    if (!givenContext.enabled && statusFilter === GIVEN_BY_ADMIN_FILTER) setStatusFilter("");
  }, [givenContext.enabled, statusFilter]);

  const listQueue = useListQueue(
    employeeId,
    "LEAD",
    useMemo(() => leads.map((l) => l.id), [leads]),
    setSelectedLeadId
  );
  const queue = listQueue.queue;

  // E4: after a cold restart during a queue call, the call-return flow opens that lead; today's stored queue run
  // comes back at that lead (only when the open lead is the one the active call is about).
  useEffect(() => {
    if (!selectedLeadId || queue) return;
    const entry = readActiveCall(employeeId);
    if (entry && entry.listType === "LEAD" && entry.leadId === selectedLeadId) listQueue.resumeFor(selectedLeadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLeadId]);

  useEffect(() => {
    if (!queueRequested || loading || !todayReminders.loaded) return;
    setQueueRequested(false);
    listQueue.start(queueOrder(leads, { calendar: workingCalendar, reminders: todayReminders.byLead, missed: todayReminders.missed }).map((item) => item.lead.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueRequested, loading, todayReminders.loaded]);

  // Same counting as the employee Home "My leads" card (lib/employeeHome.ts).
  const tabCounts = useMemo(() => stageCounts(leads) as Record<BoardStage, number>, [leads]);

  const projectOptions = useMemo(
    () => Array.from(new Set(leads.map((l) => l.project).filter(Boolean))) as string[],
    [leads]
  );

  const sourceOptions = useMemo(
    () => Array.from(new Set(leads.map((l) => l.source).filter(Boolean))) as string[],
    [leads]
  );

  // Call-return (2026-11-13): lib/useActiveCallRestore.ts brings the employee back to the lead they were calling.
  const visibleIdsRef = useRef<string[]>([]);
  const activeCall = useActiveCallRestore({
    listType: "LEAD",
    employeeId,
    loading,
    leads,
    getVisibleIds: () => visibleIdsRef.current,
    getListState: () => ({ tab: activeTab, statusFilter, sortBy, searchQuery, sourceFilter, projectFilter }),
    applyListState: (state) => {
      const tabs: string[] = [...BOARD_STAGES.map((t) => t.stage), "HISTORY"];
      if (tabs.includes(state.tab)) setActiveTab(state.tab as ActiveTab);
      setStatusFilter(state.statusFilter || "");
      if (state.sortBy) setSortBy(state.sortBy as SortOption);
      setSearchQuery(state.searchQuery || "");
      setSourceFilter(state.sourceFilter || "");
      setProjectFilter(state.projectFilter || "");
    },
    openLead: (id) => setSelectedLeadId(id),
    cardDomId: (id) => `lead-card-${id}`
  });

  const visibleLeads = useMemo(() => {

    if (activeTab === "HISTORY") {
      return [];
    }

    // Search and the Status filter both deliberately search/filter
    // across ALL of this employee's own leads, not just the
    // currently-active board-stage tab (2026-09-21) — previously the
    // tab filter ran first unconditionally, so a lead that had
    // genuinely progressed to Follow-up/Visit/Booking was invisible
    // to a search run from the default "Leads" tab, even though it
    // was correctly fetched and genuinely this employee's own
    // (confirmed live: this affected leads across multiple employees,
    // not a one-off). Matches how Admin's own leads search already
    // behaves (global by default, not stage-scoped). Status='NEW'
    // specifically needs this too — the whole point of a "New" filter
    // is finding every not-yet-touched lead regardless of which tab
    // it happens to sit in, same reasoning reused rather than a
    // second bespoke mechanism. Personal Only (2026-09-23) joins the
    // same bypass for the identical reason. Plain tab-browsing with no
    // search/status/personal-only filter active is completely
    // unchanged.
    const bypassTabFilter = Boolean(searchQuery.trim()) || Boolean(statusFilter) || personalOnlyFilter || recyclingTomorrowFilter || Boolean(homeFilter) || Boolean(extraFilter);
    let result = bypassTabFilter ? leads : leads.filter((lead) => (lead.board_stage || "LEADS") === activeTab);

    if (personalOnlyFilter) {
      result = result.filter((lead) => lead.is_personal_lead);
    }

    if (recyclingTomorrowFilter) {
      result = result.filter((lead) => recyclingTomorrowCutoffFor(lead, workingCalendar) !== null);
    }

    if (homeFilter) {
      result = homeFilterLeads(result, homeFilter, { calendar: workingCalendar, reminders: todayReminders.byLead, missed: todayReminders.missed });
      // Same as the Home "Late follow-ups" (lib/inactivityLate.ts): a NOT_INTERESTED lead is never late for inactivity.
      result = withoutInactivitySkips(result, homeFilter);
    }

    if (extraFilter) {
      result = extraFilterLeads(result, extraFilter, { calendar: workingCalendar, missed: extraReminders.missed, reminded: remindedLeads.reminded });
    }

    if (originFilter) {
      result = result.filter((lead) => leadOrigin(lead.lead_history[0]?.recycle_reason) === originFilter);
    }

    if (priorityFilter) {
      result = result.filter((lead) => lead.priority === priorityFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      // Mobile search bug fix (2026-09-24) — the raw check above
      // requires an exact-format substring match, which fails for a
      // genuinely correct number typed/pasted in a different format
      // than it's stored in (e.g. copy-pasted from a phone's own
      // Contacts/WhatsApp as "+91 98213 95679" against a stored
      // "91-9821395679") — confirmed live this is what broke search
      // for a real employee, not a regression (this exact matching
      // code hasn't changed since Phase 4). lib/normalizeMobile.ts
      // already solves exactly this for CSV duplicate-detection;
      // reused here rather than writing a second implementation.
      // Guarded on qDigits.length > 0 — an empty normalized query
      // (a pure-text search with no digits at all) must never
      // match every lead via an accidental "".includes("") on the
      // mobile channel.
      const qDigits = normalizeMobile(q);
      result = result.filter(
        (lead) =>
          lead.name?.toLowerCase().includes(q) ||
          lead.mobile?.toLowerCase().includes(q) ||
          (qDigits.length > 0 && normalizeMobile(lead.mobile).includes(qDigits)) ||
          lead.project?.toLowerCase().includes(q)
      );
    }

    if (projectFilter) {
      result = result.filter((lead) => lead.project === projectFilter);
    }

    if (sourceFilter) {
      result = result.filter((lead) => lead.source === sourceFilter);
    }

    if (statusFilter === NEEDS_CALL_FILTER) {
      result = needsCall.enabled ? needsCallFilterLeads(result, needsCall.byLeadId) : result;
    } else if (statusFilter === GIVEN_BY_ADMIN_FILTER) {
      result = givenFilterLeads(result, givenContext.byLeadId);
    } else if (statusFilter === "NEW") {
      // "New" = not called and no result yet in the current assignment, see lib/newLeadFilter.ts
      result = result.filter((lead) => isUntouchedInCurrentAssignment(lead.lead_history[0]));
    } else if (statusFilter) {
      result = result.filter((lead) => lead.status === statusFilter);
    }

    if (recyclingSoonFilter) {
      result = result.filter((lead) => {
        const h = lead.lead_history[0];
        return getRecycleCutoff(
          {
            status: lead.status,
            sla_deadline: lead.sla_deadline,
            recycle_count: lead.recycle_count,
            board_stage: lead.board_stage,
            paused_until: h?.paused_until ?? null,
            last_activity_at: h?.last_activity_at ?? null,
            pause_reason: h?.pause_reason ?? null,
            assigned_at: h?.assigned_at ?? null
          },
          h?.outcome_at ?? null
        ) !== null;
      });
    }

    // This Week / This Month are simple rolling windows (last 7 / 30
    // days from now), not calendar-week/month boundaries — a
    // deliberate simplification, not a calendar-aware filter.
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

    // The lead being called stays in the list until its result is saved (a call drops it from "New" / "Needs your call").
    result = keepActiveLeadInList(result, leads, activeCall.activeLeadId, (lead) => bypassTabFilter || (lead.board_stage || "LEADS") === activeTab);

    result = [...result].sort((a, b) => {
      // Recycling Tomorrow: whichever goes first is shown first.
      if (recyclingTomorrowFilter) {
        return (recyclingTomorrowCutoffFor(a, workingCalendar)?.getTime() ?? Infinity) - (recyclingTomorrowCutoffFor(b, workingCalendar)?.getTime() ?? Infinity);
      }


      if (sortBy === "SLA_URGENCY") {
        const aDeadline = a.sla_deadline ? new Date(a.sla_deadline).getTime() : Infinity;
        const bDeadline = b.sla_deadline ? new Date(b.sla_deadline).getTime() : Infinity;
        return aDeadline - bDeadline;
      }

      const aAssigned = new Date(a.lead_history[0]?.assigned_at || a.created_at).getTime();
      const bAssigned = new Date(b.lead_history[0]?.assigned_at || b.created_at).getTime();

      // Fresh first: fresh leads ahead of recycled ones, newest first within each.
      if (sortBy === "FRESH_FIRST") {
        const aRecycled = a.lead_history[0]?.recycle_reason ? 1 : 0;
        const bRecycled = b.lead_history[0]?.recycle_reason ? 1 : 0;
        if (aRecycled !== bRecycled) return aRecycled - bRecycled;
        return bAssigned - aAssigned;
      }

      return sortBy === "OLDEST" ? aAssigned - bAssigned : bAssigned - aAssigned;
    });

    return result;

  }, [leads, givenContext.byLeadId, needsCall, activeTab, searchQuery, projectFilter, sourceFilter, statusFilter, recyclingSoonFilter, dateRangeFilter, customStart, customEnd, sortBy, personalOnlyFilter, originFilter, priorityFilter, recyclingTomorrowFilter, workingCalendar, activeCall.activeLeadId, homeFilter, todayReminders.byLead, extraFilter, extraReminders.missed, remindedLeads.reminded]);
  visibleIdsRef.current = visibleLeads.map((lead: any) => lead.id);

  // Same fix as app/admin/leads/page.tsx's cardLeads (2026-09-18) — the
  // render loop below used to build `lead={{ ...inline object... }}`
  // fresh on every render, which defeats LeadCard's memo() exactly like
  // it did for AdminLeadCard. This screen is worse hit by it than the
  // admin one was: the 30s SLA-recheck interval (line ~197) re-renders
  // LeadList continuously all day, every employee, every shift — before
  // this fix, every single one of those ticks rebuilt every visible
  // lead's object and forced every card to re-render regardless of
  // whether anything about that lead actually changed. Deliberately
  // keyed on visibleLeads only, NOT now — `now` still legitimately
  // reaches LeadCard as its own prop (the countdown genuinely needs to
  // tick), this only stops that tick from ALSO rebuilding data that
  // hasn't changed.
  const recyclingTomorrowCount = useMemo(
    () => leads.filter((lead) => recyclingTomorrowCutoffFor(lead, workingCalendar) !== null).length,
    [leads, workingCalendar]
  );

  // "Existing client" badge data for every loaded lead — refetched only
  // when the loaded set changes, not on filter/tab changes.
  const loadedLeadIds = useMemo(() => leads.map((lead) => lead.id), [leads]);
  const siblingsByLeadId = useLeadSiblings(loadedLeadIds);

  const cardLeads = useMemo(
    () =>
      visibleLeads.map((lead: any) => ({
        id: lead.id,
        leadHistoryId: lead.lead_history[0]?.id,
        name: lead.name,
        mobile: lead.mobile,
        project: lead.project,
        source: lead.source,
        catcher_name: lead.catcher_name,
        status: lead.status,
        priority: lead.priority,
        board_stage: lead.board_stage,
        sla_deadline: lead.sla_deadline,
        recycle_count: lead.recycle_count,
        call_count: lead.lead_history[0]?.call_count ?? 0,
        outcome_at: lead.lead_history[0]?.outcome_at ?? null,
        assigned_at: lead.lead_history[0]?.assigned_at ?? null,
        assigned_by_type: lead.lead_history[0]?.assigned_by_type ?? null,
        assigned_by: lead.lead_history[0]?.assigned_by ?? null,
        reassign_note: lead.lead_history[0]?.reassign_note ?? null,
        recycle_reason: lead.lead_history[0]?.recycle_reason ?? null,
        recycled_from_status: lead.lead_history[0]?.recycled_from_status ?? null,
        recycled_from_stage: lead.lead_history[0]?.recycled_from_stage ?? null,
        last_activity_at: lead.lead_history[0]?.last_activity_at ?? null,
        paused_until: lead.lead_history[0]?.paused_until ?? null,
        pause_reason: lead.lead_history[0]?.pause_reason ?? null,
        is_personal_lead: lead.is_personal_lead ?? false,
        siblings: siblingsByLeadId[lead.id]
      })),
    [visibleLeads, siblingsByLeadId]
  );

  if (loading) {
    return (
      <div className="mx-4 mt-6 text-center text-sm text-slate-400">
        Loading your leads...
      </div>
    );
  }

  const selectedLead = leads.find((lead) => lead.id === selectedLeadId);
  const onHistoryTab = activeTab === "HISTORY";

  return (
    <>
      <ResumeCallStrip employeeId={employeeId} currentList="LEAD" openLeadId={selectedLeadId} onResumeHere={(id) => setSelectedLeadId(id)} />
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
          nameOf={(id) => leads.find((l) => l.id === id)?.name}
          onSkip={listQueue.skip}
          onOpen={listQueue.open}
          onExit={listQueue.exit}
        />
      )}
      {extraFilter && (
        <div className="mx-4 mt-3 flex">
          <button
            type="button"
            data-testid="extra-filter-chip"
            onClick={() => setExtraFilter(null)}
            aria-label={`Clear filter: ${EXTRA_FILTER_LABELS[extraFilter]}`}
            className={FB_CHIP_TAP}
          >
            <span className={FB_CHIP}>
              {EXTRA_FILTER_LABELS[extraFilter]}
              {extraFilter !== "not-called-again" && (!extraReminders.loaded || !remindedLeads.loaded) ? " (loading)" : ` (${visibleLeads.length})`}
              <span aria-hidden className="text-base leading-none">×</span>
            </span>
          </button>
        </div>
      )}
      {selectedLeadId && !loading && !selectedLead && !queue && (
        <div className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3" role="status" data-testid="stale-lead">
          <p className="text-sm font-semibold text-amber-900">This lead is no longer assigned to you.</p>
          <button type="button" onClick={() => setSelectedLeadId(null)} className="min-h-11 rounded-xl bg-white px-4 text-sm font-bold text-slate-800 shadow-sm" data-testid="stale-lead-go">
            Go to my leads
          </button>
        </div>
      )}
      {homeFilter && (
        <div className="mx-4 mt-3 flex">
          <button
            type="button"
            data-testid="home-filter-chip"
            onClick={() => setHomeFilter(null)}
            aria-label={`Clear filter: ${HOME_FILTER_LABELS[homeFilter]}`}
            className={FB_CHIP_TAP}
          >
            <span className={FB_CHIP}>
              From Home: {HOME_FILTER_LABELS[homeFilter]}
              {homeFilter === "reminders-today" && !todayReminders.loaded ? " (loading)" : ` (${visibleLeads.length})`}
              <span aria-hidden className="text-base leading-none">×</span>
            </span>
          </button>
        </div>
      )}
      <div className={FB_PANEL} data-filter-bar="leads">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <ScrollHintRow className="gap-2">
        {BOARD_STAGES.map((tab) => {
          const active = activeTab === tab.stage;

          return (
            <button
              key={tab.stage}
              onClick={() => setActiveTab(tab.stage)}
              className={fbTab(active)}
            >
              <span>{tab.emoji}</span>
              {tab.label}
              <span
                className={fbTabCount(active)}
              >
                {tabCounts[tab.stage]}
              </span>
            </button>
          );
        })}

        <button
          onClick={() => setActiveTab("HISTORY")}
          className={fbTab(onHistoryTab)}
        >
          <span>📋</span>
          History
          <span
            className={fbTabCount(onHistoryTab)}
          >
            {historyCount}
          </span>
        </button>
        </ScrollHintRow>
      </motion.div>

      {!onHistoryTab && (
        <>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.05 }}
            className="relative"
          >
            <Search size={16} className={FB_SEARCH_ICON} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, mobile, or project..."
              className={FB_SEARCH}
            />
          </motion.div>

          {/* No standalone Quick Dial / Add Personal Lead buttons here
              (2026-09-23 — removed, were here briefly) — Quick Dial
              now lives inside every LeadCard itself, next to its
              existing Call button (see LeadCard.tsx), and is the only
              entry point into the whole personal-lead-add flow. The
              actual Quick Dial state/modal/prompt machinery below is
              unchanged, just no longer has a trigger of its own up
              here — handleQuickDial (passed to every card) is what
              opens it now. */}

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.1 }}
            className={FB_GRID}
          >
            <FilterSelect value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
              <option value="">All Projects</option>
              {projectOptions.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </FilterSelect>

            <FilterSelect value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="">All Sources</option>
              {sourceOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </FilterSelect>

            <FilterSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              {needsCall.enabled && (
                <option value={NEEDS_CALL_FILTER}>{needsCallOptionText(needsCallFilterLeads(leads, needsCall.byLeadId).length)}</option>
              )}
              {givenContext.enabled && (
                <option value={GIVEN_BY_ADMIN_FILTER}>Given by admin ({givenFilterCount(leads, givenContext.byLeadId)})</option>
              )}
              {/* "New" is a filter value here, not a selectable status
                  an employee can set on a lead — those are two
                  genuinely different things (EMPLOYEE_SELECTABLE_STATUSES
                  deliberately excludes NEW/JUNK for the latter, see
                  lib/getValidNextLeadStatuses.ts's own comment), so it's
                  added here directly rather than to that list. Reuses
                  LEAD_STATUS_DISPLAY's existing "New" label/styling —
                  no new display logic needed. */}
              <option value="NEW">{LEAD_STATUS_DISPLAY.NEW.label}</option>
              {EMPLOYEE_SELECTABLE_STATUSES.map((status) => (
                <option key={status} value={status}>{LEAD_STATUS_DISPLAY[status].label}</option>
              ))}
            </FilterSelect>

            <FilterSelect value={originFilter} onChange={(e) => setOriginFilter(e.target.value as "" | LeadOrigin)}>
              <option value="">All Origins</option>
              <option value="FRESH">Fresh</option>
              <option value="RECYCLED">Recycled</option>
            </FilterSelect>

            <FilterSelect value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value as "" | LeadPriority)}>
              <option value="">All Priorities</option>
              {Object.entries(LEAD_PRIORITY_DISPLAY).map(([value, display]) => (
                <option key={value} value={value}>{display.label}</option>
              ))}
            </FilterSelect>

            <button
              type="button"
              onClick={() => setRecyclingSoonFilter((v) => !v)}
              className={fbToggle(recyclingSoonFilter)}
            >
              ⚠️ Recycling Soon
            </button>

            <button
              type="button"
              onClick={() => setRecyclingTomorrowFilter((v) => !v)}
              className={fbToggle(recyclingTomorrowFilter)}
            >
              ⏳ Recycling Tomorrow{recyclingTomorrowCount > 0 ? ` (${recyclingTomorrowCount})` : ""}
            </button>

            <button
              type="button"
              onClick={() => setPersonalOnlyFilter((v) => !v)}
              className={fbToggle(personalOnlyFilter)}
            >
              🔒 Personal Only
            </button>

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
              <option value="SLA_URGENCY">SLA Urgency</option>
              <option value="FRESH_FIRST">Fresh First</option>
            </FilterSelect>

            {dateRangeFilter === "CUSTOM" && (
              <div className="col-span-2 flex gap-2 sm:col-span-3 lg:col-span-6">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className={`flex-1 ${FB_INPUT}`}
                />
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className={`flex-1 ${FB_INPUT}`}
                />
              </div>
            )}
          </motion.div>
        </>
      )}
      </div>

      {onHistoryTab ? (
        !historyLoaded ? (
          <div className="mx-4 mt-6 text-center text-sm text-slate-400">Loading your history...</div>
        ) : slaBreachHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center mt-16 text-center px-4">
            <div className="text-5xl mb-3">📋</div>
            <h2 className="text-lg font-semibold text-gray-700">No history yet</h2>
            <p className="text-sm text-gray-500 mt-1">
              Leads that get reassigned away from you (by SLA breach or a Team Leader) will show up here.
            </p>
          </div>
        ) : (
          <div className="mx-4 mt-4 space-y-3 pb-6">
            {slaBreachHistory.map((entry: any, index: number) => (
              <SLABreachHistoryCard key={entry.lead_history_id} entry={entry} index={index} />
            ))}
          </div>
        )
      ) : visibleLeads.length === 0 ? (
        <div className="flex flex-col items-center justify-center mt-16 text-center px-4">
          <div className="text-5xl mb-3">
            {BOARD_STAGES.find((t) => t.stage === activeTab)?.emoji || "📋"}
          </div>
          <h2 className="text-lg font-semibold text-gray-700">No leads here</h2>
          <p className="text-sm text-gray-500 mt-1">
            {activeTab === "LEADS"
              ? "New leads assigned to you will show up here."
              : "Move leads here from the Lead Detail screen as you work them."}
          </p>
        </div>
      ) : (
        <div data-testid={cardV2 ? "card-list" : undefined} className={cardV2 ? `${CARD_LIST_CLASS} ${CARD_GRID_CLASS}${queue ? " lg:pb-40" : ""}` : CARD_LIST_CLASS}>
          {cardLeads.map((cardLead, index) => (
            <CardComponent
              key={cardLead.id}
              now={now}
              index={index}
              onOpen={handleOpenLead}
              onQuickDial={handleQuickDial}
              lead={cardLead}
              previouslyWith={journey.tags.has(cardLead.id) ? journey.tags.get(cardLead.id)?.previously_with ?? null : undefined}
              onJourney={journey.tags.has(cardLead.id) ? openJourney : undefined}
            />
          ))}
        </div>
      )}

      {journeyLeadId && <ReassignedJourneySheet leadId={journeyLeadId} onClose={closeJourney} />}

      {selectedLead && (
        <LeadDetailModal
          // E4: a different lead (queue Next / Skip, Resume here) gets a fresh sheet, so nothing typed carries over.
          key={selectedLead.id}
          onQueueSkip={queue && queue.ids[queue.index] === selectedLead.id ? listQueue.skip : undefined}
          givenContext={givenContext.byLeadId.get(selectedLead.id) ?? null}
          lead={{
            id: selectedLead.id,
            leadHistoryId: selectedLead.lead_history[0]?.id,
            name: selectedLead.name,
            mobile: selectedLead.mobile,
            project: selectedLead.project,
            catcherName: selectedLead.catcher_name ?? null,
            status: selectedLead.status,
            callCount: selectedLead.lead_history[0]?.call_count ?? 0,
            boardStage: (selectedLead.board_stage as BoardStage) || "LEADS",
            assignedByType: selectedLead.lead_history[0]?.assigned_by_type ?? null,
            assignedBy: selectedLead.lead_history[0]?.assigned_by ?? null,
            reassignNote: selectedLead.lead_history[0]?.reassign_note ?? null,
            pausedUntil: selectedLead.lead_history[0]?.paused_until ?? null,
            pauseReason: selectedLead.lead_history[0]?.pause_reason ?? null,
            pauseNote: selectedLead.lead_history[0]?.pause_note ?? null,
            pauseVerifiedByName: selectedLead.lead_history[0]?.pause_verified_by?.name ?? null,
            pauseVerifiedAt: selectedLead.lead_history[0]?.pause_verified_at ?? null,
            isPersonalLead: Boolean(selectedLead.is_personal_lead),
            createdAt: selectedLead.created_at ?? null,
            lastCallClickAt: selectedLead.lead_history[0]?.last_call_click_at ?? null,
            outcomeAt: selectedLead.lead_history[0]?.outcome_at ?? null
          }}
          onClose={() => {
            // Scroll-preserve on detail-close (2026-10-01) — same gap
            // as the Call button's scroll-to-called-lead fix
            // (lib/lastCalledLead.ts), different trigger: opening a
            // lead's detail view and updating a log/note, then closing
            // it, was landing back at the top of the list instead of
            // staying on this card. No tab-reload/backgrounding is
            // involved here (unlike the Call case, which needs
            // sessionStorage specifically to survive that), so this
            // reuses scrollToAndHighlightCard directly rather than
            // round-tripping through sessionStorage for no reason --
            // same restore mechanism, synchronous trigger instead of
            // the `loading`-gated one-time consume. requestAnimationFrame
            // waits one paint for the modal to actually unmount and the
            // card to be back in the DOM before scrolling to it.
            const id = selectedLead.id;
            // Queue: closed right after a saved result -> no auto-open, the bar moves on to the next lead.
            listQueue.onClosed();
            setSelectedLeadId(null);
            requestAnimationFrame(() => scrollToAndHighlightCard(`lead-card-${id}`));
          }}
          onUpdated={(updates) => {
            handleLeadUpdated(selectedLead.id, updates);
            givenContext.refresh();
            // Queue: a saved result moves on to the next lead (after the "Update logged." toast is seen).
            listQueue.onSaved(selectedLead.id);
          }}
          onBoardStageChanged={(stage) => handleBoardStageChanged(selectedLead.id, stage)}
          onLeadGone={() => {
            // Given to someone else while the card was open (2026-11-15): drop the card now, then reload the list.
            const goneId = selectedLead.id;
            setSelectedLeadId(null);
            setLeads((prev) => prev.filter((l) => l.id !== goneId));
            loadLeads();
          }}
          onPauseChanged={(pause) => handlePauseChanged(selectedLead.id, pause)}
        />
      )}

      {addPersonalLeadOpen && (
        <AddPersonalLeadModal
          onClose={() => setAddPersonalLeadOpen(false)}
          onCreated={handlePersonalLeadCreated}
          initialMobile={addPersonalLeadInitialMobile}
        />
      )}

      {quickDialOpen && <QuickDialModal onClose={() => setQuickDialOpen(false)} />}

      {/* Quick Dial "Add as Personal Lead?" prompt (2026-09-23) —
          appears once, driven by the visibilitychange effect above.
          Portaled for the same reason every other modal here is (a
          transformed motion.div ancestor would otherwise mis-position
          a plain fixed element) — see AdminLeadHistoryModal.tsx's own
          comment on this exact issue. "No" clears the prompt with
          nothing saved; "Yes" hands the number to the existing
          AddPersonalLeadModal pre-filled, reusing it rather than a
          second create-lead UI. */}
      {quickDialPromptMobile &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div onClick={() => setQuickDialPromptMobile(null)} className="absolute inset-0 bg-black/40" />
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              className="relative w-full max-w-sm bg-white rounded-[24px] shadow-2xl p-6"
            >
              <p className="text-sm font-bold text-slate-800 mb-1">Add as Personal Lead?</p>
              <p className="text-xs text-slate-500 mb-4">
                You just quick-dialed <span className="font-semibold">{quickDialPromptMobile}</span>. Log it so it's tracked, with no SLA timer.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setQuickDialPromptMobile(null)}
                  className="flex-1 h-11 rounded-xl text-sm font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition"
                >
                  No
                </button>
                <button
                  onClick={() => {
                    setAddPersonalLeadInitialMobile(quickDialPromptMobile);
                    setQuickDialPromptMobile(null);
                    setAddPersonalLeadOpen(true);
                  }}
                  className="flex-1 h-11 rounded-xl font-semibold text-white bg-gradient-to-r from-slate-800 to-slate-900"
                >
                  Yes, Add
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}
    </>
  );
}

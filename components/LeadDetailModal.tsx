"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { X, Phone, Loader2, Send, Repeat, MessageCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { logCallClick } from "@/lib/logCallClick";
import { saveLeadUpdate, showLeadMovedAwayToast, showSaveKeptToast } from "@/lib/resultSave";
import { isLeadClosedError, isLeadMovedAwayError, LEAD_CLOSED_MESSAGE } from "@/lib/resilientLeadUpdate";
import { logAnomaly } from "@/lib/logAnomaly";
import { SESSION_EXPIRED_CODE } from "@/lib/sessionGuard";
import { clearLeadUpdateDraft, draftReturnPath, loadLeadUpdateDraft, saveLeadUpdateDraft } from "@/lib/leadUpdateDraft";
import GivenLeadContextBox from "./GivenLeadContextBox";
import type { GivenLeadContext } from "@/lib/givenLeadContext";
import type { ContactMethod } from "@/lib/callQuality";
import HowDidYouTalk from "@/components/HowDidYouTalk";
import toast from "react-hot-toast";
import { getValidNextLeadStatuses, LeadStatus } from "@/lib/getValidNextLeadStatuses";
import { LEAD_STATUS_DISPLAY } from "@/lib/leadStatusDisplay";
import { BoardStage } from "@/lib/leadBoardStageDisplay";
import { LEAD_POINTS } from "@/lib/calculateLeadPoints";
import { AssignedBySource } from "@/lib/assignedByDisplay";
import { buildWhatsAppLink } from "@/lib/buildWhatsAppLink";
import LeadProjectAssetsSection from "./LeadProjectAssetsSection";
import CostSheetSection from "./CostSheetSection";
import LeadExtraDataSection from "./LeadExtraDataSection";
import { getCachedNotes, setCachedNotes } from "@/lib/notesCache";

export interface LeadDetailLead {
  id: string;
  leadHistoryId: string;
  name: string;
  mobile: string;
  project: string | null;
  catcherName: string | null;
  status: LeadStatus;
  callCount: number;
  boardStage: BoardStage;
  assignedByType: AssignedBySource["assigned_by_type"] | null;
  assignedBy: { name: string } | null;
  reassignNote: string | null;
  pausedUntil: string | null;
  pauseReason: "SNOOZE" | "VISIT_LOCK" | "VISIT_PENDING_VERIFICATION" | null;
  pauseNote: string | null;
  pauseVerifiedByName: string | null;
  pauseVerifiedAt: string | null;
  // Personal lead v2 (2026-10-08): a first visit on a personal lead less
  // than 2h after it was created needs a note (log_site_visit_atomic).
  isPersonalLead?: boolean;
  createdAt?: string | null;
  // 2026-12-09 (result nudge, display only): this assignment's last call tap and last result time.
  lastCallClickAt?: string | null;
  outcomeAt?: string | null;
}

export const RESULT_NUDGE = "This call still needs a result. Choose one to finish.";
// A call tap with no result saved after it (same rule as the Home's "calls need a result", without the grace).
export function callNeedsResult(clickAt: string | null | undefined, outcomeAt: string | null | undefined): boolean {
  if (!clickAt) return false;
  const c = Date.parse(clickAt);
  return Number.isFinite(c) && (!outcomeAt || Date.parse(outcomeAt) < c);
}

// Note-only confirm (2026-12-11): a save with no status while the call still needs a result asks once first.
export const NOTE_ONLY_CONFIRM = {
  title: "Save note without a result?",
  body: "This call still needs a result. If you save only the note, this lead will stay in 'Calls need a result'.",
  choose: "Choose a result",
  saveOnly: "Save note only"
};
export function needsNoteOnlyConfirm(status: string | null, note: string, reminderValue: string, clickAt: string | null | undefined, outcomeAt: string | null | undefined): boolean {
  return !status && (note.trim() !== "" || reminderValue !== "") && callNeedsResult(clickAt, outcomeAt);
}

interface LeadNote {
  id: string;
  note: string;
  created_at: string;
}

interface LeadDetailModalProps {
  lead: LeadDetailLead;
  givenContext?: GivenLeadContext | null;
  onClose: () => void;
  onUpdated: (updates: { status?: LeadStatus; callCount: number }) => void;
  onBoardStageChanged: (boardStage: BoardStage) => void;
  // The lead was given to someone else while this was open (2026-11-15): the list drops the card.
  onLeadGone?: () => void;
  // Home queue (E4): when given, a "Skip to next" button shows at the top of the sheet. Optional, display only.
  onQueueSkip?: () => void;
  onPauseChanged: (pause: { pausedUntil: string | null; pauseReason: string | null; pauseNote: string | null }) => void;
}

// The write-side counterpart to LeadCard. Two independent action
// groups:
//   1. Log Update — status change + optional note + call-count, via
//      log_lead_update_atomic (unchanged from before the Lead Board).
//   2. Move Lead — board_stage changes (Follow-up is a plain column
//      update; Visit/Booking go through their own atomic RPCs since
//      they have side effects — a site_visits row, and for Booking,
//      status -> CONVERTED plus a company-wide notification).
// status and board_stage are deliberately independent state, per the
// approved design — Log Update never touches board_stage, and Move
// Lead never touches status except the one explicit case (Booking).
export default function LeadDetailModal({ lead, givenContext, onClose, onUpdated, onBoardStageChanged, onPauseChanged, onLeadGone, onQueueSkip }: LeadDetailModalProps) {

  const [notes, setNotes] = useState<LeadNote[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(true);
  const [selectedStatus, setSelectedStatus] = useState<LeadStatus | null>(null);
  // Result nudge (2026-12-09): soft and display only; saving is never blocked.
  const [clickAt, setClickAt] = useState<string | null>(lead.lastCallClickAt ?? null);
  const [resultAt, setResultAt] = useState<string | null>(lead.outcomeAt ?? null);
  const [confirmNoteOnly, setConfirmNoteOnly] = useState(false);
  const statusPickerRef = useRef<HTMLDivElement>(null);
  const [resultNudge, setResultNudge] = useState(false);
  // Call Quality "How did you talk?" (2026-10-29), sent with the status.
  const [contactMethod, setContactMethod] = useState<ContactMethod>("CRM_CALL");
  const [noteText, setNoteText] = useState("");
  const [reminderValue, setReminderValue] = useState("");
  const [reminderUnit, setReminderUnit] = useState<"hours" | "days" | "months">("days");
  const [submitting, setSubmitting] = useState(false);

  const [visitPromptOpen, setVisitPromptOpen] = useState(false);
  const [visitNote, setVisitNote] = useState("");
  const visitNoteRequired =
    Boolean(lead.isPersonalLead) && Boolean(lead.createdAt) && Date.now() - Date.parse(lead.createdAt as string) < 2 * 60 * 60 * 1000;
  const [bookingConfirmOpen, setBookingConfirmOpen] = useState(false);
  const [moving, setMoving] = useState(false);

  // Snooze — see the "Pause" card below the Move Lead section. A
  // planned client-hold, employee-initiated, always requires a reason
  // (snooze_lead_atomic rejects without one — this isn't just a UI
  // nicety, it's genuinely enforced server-side, same "structurally
  // impossible to skip" posture the rest of this app uses). Distinct
  // from VISIT_LOCK, which is never started from here — that's set
  // automatically once a Sales Coordinator/Admin verifies a visit.
  const [snoozeFormOpen, setSnoozeFormOpen] = useState(false);
  const [snoozeMonths, setSnoozeMonths] = useState("3");
  const [snoozeReason, setSnoozeReason] = useState("");
  const [snoozing, setSnoozing] = useState(false);
  const [cancellingSnooze, setCancellingSnooze] = useState(false);

  // Request Transfer — an employee-initiated ask for Admin to hand this
  // lead to someone else (wrong project fit, etc.). Same "reason always
  // required" posture as Snooze above, enforced both here and server-side
  // by request_lead_transfer_atomic. pendingTransfer is loaded up front so
  // reopening this modal after already requesting shows the waiting state
  // instead of letting the employee fire a second request blind (the RPC
  // itself blocks duplicates, but surfacing that only as a toast error
  // after the fact would be a worse experience than just showing it).
  const [pendingTransfer, setPendingTransfer] = useState<{ id: string; reason: string } | null>(null);
  const [loadingTransfer, setLoadingTransfer] = useState(true);
  const [transferFormOpen, setTransferFormOpen] = useState(false);
  const [transferReason, setTransferReason] = useState("");
  const [requestingTransfer, setRequestingTransfer] = useState(false);

  // What was typed when saving failed because the login expired (see lib/leadUpdateDraft.ts).
  useEffect(() => {
    const draft = loadLeadUpdateDraft(lead.id);
    if (!draft) return;
    setSelectedStatus(draft.status as LeadStatus | null);
    setNoteText(draft.note);
    setReminderValue(draft.reminderValue);
    setReminderUnit(draft.reminderUnit as "hours" | "days");
    if (draft.contactMethod) setContactMethod(draft.contactMethod as ContactMethod);
    setKeptDraft(true);
    toast.success("Your unsaved update was restored. Check it and save again.", { id: "draft-restored" });
  }, [lead.id]);

  // Result save on a bad network (2026-11-14, lib/resultSave.tsx): a kept update is tried again once the phone is
  // back online, and can be discarded.
  const [keptDraft, setKeptDraft] = useState(false);
  const submitRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const onOnline = () => {
      if (keptDraft && !submitting) void submitRef.current();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [keptDraft, submitting]);

  function discardKeptUpdate() {
    clearLeadUpdateDraft(lead.id);
    setKeptDraft(false);
    setNoteText("");
    setReminderValue("");
    setReminderUnit("days");
    setSelectedStatus(null);
    setContactMethod("CRM_CALL");
    toast.success("Kept update discarded.");
  }

  useEffect(() => {
    loadNotes();
    loadPendingTransfer();
  }, [lead.leadHistoryId]);

  async function loadPendingTransfer() {
    setLoadingTransfer(true);

    const { data, error } = await supabase
      .from("lead_transfer_requests")
      .select("id, reason")
      .eq("lead_id", lead.id)
      .eq("status", "PENDING")
      .maybeSingle();

    setPendingTransfer(!error && data ? data : null);
    setLoadingTransfer(false);
  }

  // force: after a save here. Otherwise a reopen within a minute uses lib/notesCache.ts (cleared on any realtime change).
  async function loadNotes(force = false) {
    const cached = force ? null : getCachedNotes<LeadNote>(lead.leadHistoryId);
    if (cached) {
      setNotes(cached);
      setLoadingNotes(false);
      return;
    }
    setLoadingNotes(true);

    const { data, error } = await supabase
      .from("lead_notes")
      .select("id, note, created_at")
      .eq("lead_history_id", lead.leadHistoryId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      setNotes(data);
      setCachedNotes(lead.leadHistoryId, data);
    }

    setLoadingNotes(false);
  }

  // Same fire-and-forget pattern LeadCard uses — this drawer's own
  // Call/WhatsApp links previously had no tracking at all, meaning a
  // click from here (rather than the card) never recorded
  // first_call_at/first_whatsapp_at.
  function handleCallClick() {
    setClickAt(new Date().toISOString());
    logCallClick(lead.leadHistoryId, lead.id);
  }

  function handleWhatsAppClick() {
    supabase
      .rpc("log_whatsapp_click_atomic", { p_lead_history_id: lead.leadHistoryId })
      .then(({ error }) => {
        if (error) console.error("log_whatsapp_click_atomic failed:", error.message);
      });
  }

  const validNextStatuses = getValidNextLeadStatuses(lead.status, lead.boardStage);
  const isTerminal = validNextStatuses.length === 0;

  // Board moves stop once a lead is Booked (terminal) or its status
  // is otherwise terminal (JUNK) — same reasoning as Log Update. The
  // boardStage==='BOOKING' half is redundant with isTerminal now that
  // it factors board_stage in too, kept explicit anyway since it
  // costs nothing and makes the intent obvious without tracing into
  // isLeadTerminal.
  const boardMovesDisabled = isTerminal || lead.boardStage === "BOOKING";

  submitRef.current = submitUpdate;

  // The "Log Update" button: asks once when only a note / reminder is saved while the call still needs a result.
  // Retries (kept draft, toast) call submitUpdate directly, so the question never comes twice.
  function onLogUpdateClick() {
    if (needsNoteOnlyConfirm(selectedStatus, noteText, reminderValue, clickAt, resultAt)) {
      setConfirmNoteOnly(true);
      return;
    }
    void submitUpdate();
  }

  function chooseResultInstead() {
    setConfirmNoteOnly(false);
    statusPickerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }

  function saveNoteOnly() {
    setConfirmNoteOnly(false);
    void submitUpdate();
  }

  async function submitUpdate() {
    setSubmitting(true);

    try {

      const startedAt = Date.now();
      const kept = loadLeadUpdateDraft(lead.id);
      const outcome = await saveLeadUpdate({
        p_lead_id: lead.id,
        p_lead_history_id: lead.leadHistoryId,
        p_new_status: selectedStatus,
        p_note: noteText.trim() || null,
        p_reminder_value: reminderValue ? parseInt(reminderValue, 10) : null,
        p_reminder_unit: reminderValue ? reminderUnit : null
      }, contactMethod, kept?.pendingSince ?? null);

      if (outcome.kind === "network") {
        // Not saved and no answer from the server: keep everything typed, try again later (never twice: the next try
        // first checks whether this one landed).
        saveLeadUpdateDraft(
          lead.id,
          { status: selectedStatus, note: noteText, reminderValue, reminderUnit, contactMethod, pendingSince: kept?.pendingSince ?? startedAt },
          null
        );
        setKeptDraft(true);
        showSaveKeptToast(() => void submitRef.current());
        return;
      }

      const error = outcome.kind === "server" ? outcome.error : null;
      if (error && isLeadMovedAwayError(error)) {
        // Given to someone else while the card was open: never retried, never kept (it can not be saved any more),
        // what was typed is shown with a Copy button, and the card leaves the list.
        clearLeadUpdateDraft(lead.id);
        setKeptDraft(false);
        showLeadMovedAwayToast(noteText);
        void logAnomaly(supabase, {
          source: "lead_update:moved_away",
          severity: "info",
          message: "An update was refused because the lead had been given to someone else while its card was open",
          context: { leadId: lead.id, page: window.location.pathname, hadNote: noteText.trim().length > 0 }
        });
        if (onLeadGone) onLeadGone();
        else onClose();
        return;
      }
      if (error) {
        if (error.code === SESSION_EXPIRED_CODE) {
          saveLeadUpdateDraft(
            lead.id,
            { status: selectedStatus, note: noteText, reminderValue, reminderUnit, contactMethod },
            draftReturnPath(window.location.pathname, lead.id)
          );
        }
        toast.error(isLeadClosedError(error) ? LEAD_CLOSED_MESSAGE : error.message || "Could not log this update.");
        return;
      }

      clearLeadUpdateDraft(lead.id);
      setKeptDraft(false);
      toast.success("Update logged.");
      // Note / reminder only, while a call still needs a result: a gentle reminder under the buttons (the save stands).
      if (selectedStatus) {
        setResultAt(new Date().toISOString());
        setResultNudge(false);
      } else {
        setResultNudge(callNeedsResult(clickAt, resultAt));
      }

      onUpdated({
        status: selectedStatus || undefined,
        callCount: lead.callCount + 1
      });

      setNoteText("");
      setReminderValue("");
      setReminderUnit("days");
      setSelectedStatus(null);
      setContactMethod("CRM_CALL");
      loadNotes(true);

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong logging this update.");
    } finally {
      setSubmitting(false);
    }
  }

  async function moveToFollowUp() {
    setMoving(true);

    try {

      // RPC, not a raw table update — the RLS policy that used to
      // allow this (leads_owner_update) was column-unrestricted, so
      // an employee could in principle have directly PATCHed any
      // column on their own owned lead (status, sla_deadline, etc.)
      // via a raw API call, not just board_stage. This RPC only ever
      // touches board_stage/board_stage_changed_at server-side.
      const { error } = await supabase.rpc("move_lead_to_followup_atomic", {
        p_lead_id: lead.id
      });

      if (error) {
        toast.error(error.message || "Could not move this lead.");
        return;
      }

      toast.success("Moved to Follow-up.");
      onBoardStageChanged("FOLLOW_UP");

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setMoving(false);
    }
  }

  async function moveToVisit(visitType: "VISIT" | "REVISIT") {
    setMoving(true);

    try {

      const points = visitType === "VISIT" ? LEAD_POINTS.VISIT : LEAD_POINTS.REVISIT;

      if (visitType === "VISIT" && visitNoteRequired && visitNote.trim().length < 10) {
        toast.error("Please add a short note about this visit (at least 10 characters) — this personal lead was created recently.");
        return;
      }

      const { error } = await supabase.rpc("log_site_visit_atomic", {
        p_lead_id: lead.id,
        p_event_type: visitType,
        p_points: points,
        ...(visitType === "VISIT" && visitNote.trim() ? { p_note: visitNote.trim() } : {})
      });

      if (error) {
        toast.error(
          error.message?.includes("PERSONAL_LEAD_NOTE_REQUIRED")
            ? "Please add a short note about this visit (at least 10 characters) — this personal lead was created recently."
            : error.message || "Could not log this visit."
        );
        return;
      }
      setVisitNote("");

      toast.success(visitType === "VISIT" ? "First visit logged." : "Revisit logged.");
      setVisitPromptOpen(false);
      onBoardStageChanged("VISIT");

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setMoving(false);
    }
  }

  async function confirmBooking() {
    setMoving(true);

    try {

      const { error } = await supabase.rpc("log_booking_atomic", {
        p_lead_id: lead.id,
        p_points: LEAD_POINTS.BOOKED
      });

      if (error) {
        toast.error(error.message || "Could not log this booking.");
        return;
      }

      toast.success("🎉 Booking logged!");
      setBookingConfirmOpen(false);
      onBoardStageChanged("BOOKING");

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setMoving(false);
    }
  }

  async function submitSnooze() {

    if (!snoozeReason.trim()) {
      toast.error("A reason is required to snooze this lead.");
      return;
    }

    setSnoozing(true);

    try {

      const { error } = await supabase.rpc("snooze_lead_atomic", {
        p_lead_history_id: lead.leadHistoryId,
        p_duration_months: parseInt(snoozeMonths, 10),
        p_reason: snoozeReason.trim()
      });

      if (error) {
        toast.error(error.message || "Could not snooze this lead.");
        return;
      }

      const snoozedUntil = new Date();
      snoozedUntil.setMonth(snoozedUntil.getMonth() + parseInt(snoozeMonths, 10));

      toast.success("Lead snoozed.");
      setSnoozeFormOpen(false);
      setSnoozeReason("");
      onPauseChanged({
        pausedUntil: snoozedUntil.toISOString(),
        pauseReason: "SNOOZE",
        pauseNote: snoozeReason.trim()
      });

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong snoozing this lead.");
    } finally {
      setSnoozing(false);
    }
  }

  async function cancelSnooze() {
    setCancellingSnooze(true);

    try {

      const { error } = await supabase.rpc("cancel_snooze_atomic", {
        p_lead_history_id: lead.leadHistoryId
      });

      if (error) {
        toast.error(error.message || "Could not cancel the snooze.");
        return;
      }

      toast.success("Snooze cancelled.");
      onPauseChanged({ pausedUntil: null, pauseReason: null, pauseNote: null });

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setCancellingSnooze(false);
    }
  }

  async function submitTransferRequest() {

    if (!transferReason.trim()) {
      toast.error("A reason is required to request a transfer.");
      return;
    }

    setRequestingTransfer(true);

    try {

      const { data, error } = await supabase.rpc("request_lead_transfer_atomic", {
        p_lead_id: lead.id,
        p_reason: transferReason.trim()
      });

      if (error) {
        toast.error(error.message || "Could not submit the transfer request.");
        return;
      }

      toast.success("Transfer request sent to Admin.");
      setPendingTransfer({ id: data as string, reason: transferReason.trim() });
      setTransferFormOpen(false);
      setTransferReason("");

    } catch (err) {
      console.log(err);
      toast.error("Something went wrong requesting this transfer.");
    } finally {
      setRequestingTransfer(false);
    }
  }

  const isPaused = Boolean(lead.pausedUntil && new Date(lead.pausedUntil) > new Date());

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.45 }}
        onClick={onClose}
        className="fixed inset-0 bg-black z-40"
      />

      <motion.div
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        transition={{ type: "spring", stiffness: 120, damping: 18 }}
        className="fixed top-0 right-0 h-full w-full sm:w-[420px] z-50 bg-[#FBF9F4] shadow-2xl overflow-y-auto"
      >
        <div className="relative pt-6 pb-6 px-6 bg-gradient-to-br from-[#FFFDF8] to-[#F3ECDA]">
          <div className="absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-[#B8860B] via-[#E8C766] to-[#B8860B]" />

          <button
            onClick={onClose}
            className="absolute top-5 right-5 h-8 w-8 flex items-center justify-center rounded-full border border-[#D4AF37]/40 text-slate-500 hover:text-slate-800 hover:border-[#D4AF37] bg-white/60 transition"
          >
            <X size={16} />
          </button>

          {/* Home queue (2026-11-19, E4): one-tap Skip, only when the list passes onQueueSkip. Nothing else here changes. */}
          {onQueueSkip && (
            <div className="mb-3 flex items-center justify-between gap-3 pr-10">
              <span className="text-xs font-semibold text-slate-500">Next lead queue</span>
              <button
                type="button"
                data-testid="sheet-queue-skip"
                onClick={onQueueSkip}
                className="min-h-11 rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
              >
                Skip to next
              </button>
            </div>
          )}

          <p className="text-[10px] font-semibold tracking-[0.2em] text-amber-600 uppercase mb-2">
            Lead Detail
          </p>
          <h2 className="text-xl font-bold text-slate-800 pr-10">{lead.name}</h2>
          {lead.project && <p className="text-sm text-slate-500 mt-0.5">{lead.project}</p>}
          {lead.catcherName && (
            <p className="text-sm text-amber-700 font-semibold mt-1">🎣 Caught by: {lead.catcherName}</p>
          )}

          <span
            className={`inline-block mt-3 text-[11px] font-semibold px-2.5 py-1 rounded-full ${LEAD_STATUS_DISPLAY[lead.status].badgeClassName}`}
          >
            {LEAD_STATUS_DISPLAY[lead.status].label}
          </span>

          <GivenLeadContextBox context={givenContext ?? null} />

          {lead.assignedByType === "TEAM_LEADER" && (
            <div className="flex items-start gap-1.5 mt-3 rounded-xl bg-amber-50 border border-amber-100 px-2.5 py-2">
              <Repeat size={12} className="text-amber-600 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-800 leading-relaxed">
                {lead.assignedBy?.name || "Your Team Leader"} reassigned this lead to you
                {lead.reassignNote && (
                  <>
                    {" "}— <span className="font-semibold">{lead.reassignNote}</span>
                  </>
                )}
              </p>
            </div>
          )}

          <div className="mt-4 flex items-center gap-2">
            <a
              href={`tel:${lead.mobile}`}
              onClick={handleCallClick}
              className="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-500 text-slate-900 text-sm font-semibold shadow-[0_8px_20px_rgba(217,119,6,0.3)]"
            >
              <Phone size={15} />
              Call
            </a>

            <a
              href={buildWhatsAppLink(lead.mobile)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleWhatsAppClick}
              className="flex-1 flex items-center justify-center gap-2 h-11 rounded-xl bg-emerald-500 text-white text-sm font-semibold shadow-[0_8px_20px_rgba(16,185,129,0.3)]"
            >
              <MessageCircle size={15} />
              WhatsApp
            </a>
          </div>
        </div>

        <div className="px-6 py-6 space-y-6">

          {!boardMovesDisabled && (
            <div className="rounded-2xl bg-white border border-slate-100 shadow-md p-5">
              <p className="text-sm font-bold text-slate-800 mb-3">Move Lead</p>

              {visitPromptOpen ? (
                <div>
                  <p className="text-xs text-slate-500 mb-2">Is this the first visit or a revisit?</p>
                  {visitNoteRequired && (
                    <div className="mb-2">
                      <p className="text-[11px] text-blue-700 mb-1">
                        🔖 This personal lead was just created — a short note is required for the first visit (the Coordinator will see it).
                      </p>
                      <textarea
                        value={visitNote}
                        onChange={(e) => setVisitNote(e.target.value)}
                        rows={2}
                        maxLength={300}
                        placeholder="e.g. Client came to the site with me"
                        className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-200"
                      />
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      disabled={moving}
                      onClick={() => moveToVisit("VISIT")}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-800 text-white disabled:opacity-60"
                    >
                      First Visit
                    </button>
                    <button
                      disabled={moving}
                      onClick={() => moveToVisit("REVISIT")}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 disabled:opacity-60"
                    >
                      Revisit
                    </button>
                  </div>
                  <button
                    onClick={() => setVisitPromptOpen(false)}
                    className="text-xs text-slate-400 mt-2"
                  >
                    Cancel
                  </button>
                </div>
              ) : bookingConfirmOpen ? (
                <div>
                  <p className="text-xs text-slate-500 mb-3">
                    Confirm booking? This closes the lead and notifies the whole team.
                  </p>
                  <div className="flex gap-2">
                    <button
                      disabled={moving}
                      onClick={confirmBooking}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-green-600 text-white disabled:opacity-60"
                    >
                      {moving ? "Logging..." : "Confirm Booking"}
                    </button>
                    <button
                      disabled={moving}
                      onClick={() => setBookingConfirmOpen(false)}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {lead.boardStage !== "FOLLOW_UP" && (
                    <button
                      disabled={moving}
                      onClick={moveToFollowUp}
                      className="text-xs font-semibold px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-60"
                    >
                      📞 Move to Follow-up
                    </button>
                  )}
                  {lead.boardStage !== "VISIT" ? (
                    <button
                      disabled={moving}
                      onClick={() => setVisitPromptOpen(true)}
                      className="text-xs font-semibold px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-60"
                    >
                      🏠 Move to Visit
                    </button>
                  ) : (
                    // Once already in the Visit column, "Move to
                    // Visit" (which asks First Visit vs Revisit) no
                    // longer applies — every further visit here IS a
                    // revisit by definition, so this logs it directly
                    // rather than via a button that would otherwise
                    // never reappear. Without this, Revisit was
                    // structurally unreachable after the first visit —
                    // the whole point of a revisit resetting the
                    // Client-Lock could never actually be triggered.
                    <button
                      disabled={moving}
                      onClick={() => moveToVisit("REVISIT")}
                      className="text-xs font-semibold px-3 py-2 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-60"
                    >
                      🔄 Log Revisit
                    </button>
                  )}
                  <button
                    disabled={moving}
                    onClick={() => setBookingConfirmOpen(true)}
                    className="text-xs font-semibold px-3 py-2 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-500 text-slate-900 hover:opacity-90 disabled:opacity-60"
                  >
                    ✅ Move to Booking
                  </button>
                </div>
              )}
            </div>
          )}

          {!isTerminal && (
            isPaused ? (
              <div
                className={`rounded-2xl border p-5 ${
                  lead.pauseReason === "VISIT_LOCK"
                    ? "bg-emerald-50 border-emerald-100"
                    : lead.pauseReason === "VISIT_PENDING_VERIFICATION"
                    ? "bg-amber-50 border-amber-100"
                    : "bg-slate-50 border-slate-200"
                }`}
              >
                <p className="text-sm font-bold text-slate-800">
                  {lead.pauseReason === "VISIT_LOCK"
                    ? "🔒 Visit-Locked"
                    : lead.pauseReason === "VISIT_PENDING_VERIFICATION"
                    ? "⏳ Visit Pending Verification"
                    : "😴 Snoozed"}
                </p>
                <p className="text-sm text-slate-700 mt-1.5 leading-relaxed">
                  {lead.pauseReason === "VISIT_LOCK" ? (
                    <>
                      {lead.pauseVerifiedByName && (
                        <>
                          Your visit was verified by{" "}
                          <span className="font-semibold">{lead.pauseVerifiedByName}</span>
                          {lead.pauseVerifiedAt && (
                            <>
                              {" "}on{" "}
                              <span className="font-semibold">
                                {new Date(lead.pauseVerifiedAt).toLocaleDateString([], {
                                  month: "long",
                                  day: "numeric",
                                  year: "numeric"
                                })}
                              </span>
                            </>
                          )}
                          .{" "}
                        </>
                      )}
                      This lead is locked to you until{" "}
                      <span className="font-semibold">
                        {new Date(lead.pausedUntil!).toLocaleDateString([], {
                          month: "long",
                          day: "numeric",
                          year: "numeric"
                        })}
                      </span>
                      . If you don&apos;t bring them back for a revisit before then, this lead may be
                      reassigned to another team member.
                    </>
                  ) : lead.pauseReason === "VISIT_PENDING_VERIFICATION" ? (
                    <>
                      Your visit is being reviewed by the Sales Coordinator — once verified, this lead
                      will be locked to you for 1 month. No action needed, check back soon. (Review
                      window ends{" "}
                      <span className="font-semibold">
                        {new Date(lead.pausedUntil!).toLocaleDateString([], {
                          month: "long",
                          day: "numeric",
                          year: "numeric"
                        })}
                      </span>
                      .)
                    </>
                  ) : (
                    <>
                      Snoozed until{" "}
                      <span className="font-semibold">
                        {new Date(lead.pausedUntil!).toLocaleDateString([], {
                          month: "long",
                          day: "numeric",
                          year: "numeric"
                        })}
                      </span>
                      . This lead won&apos;t be reassigned while snoozed.
                      {lead.pauseNote && (
                        <>
                          {" "}— <span className="italic">&ldquo;{lead.pauseNote}&rdquo;</span>
                        </>
                      )}
                    </>
                  )}
                </p>

                {lead.pauseReason === "SNOOZE" && (
                  <button
                    disabled={cancellingSnooze}
                    onClick={cancelSnooze}
                    className="mt-3 text-xs font-semibold text-blue-700 hover:text-blue-900 disabled:opacity-60"
                  >
                    {cancellingSnooze ? "Cancelling..." : "Cancel snooze"}
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-white border border-slate-100 shadow-md p-5">
                {snoozeFormOpen ? (
                  <div>
                    <p className="text-sm font-bold text-slate-800 mb-3">Snooze this lead</p>

                    <div className="flex items-center gap-2 mb-3">
                      <label className="text-xs text-slate-500 shrink-0">For</label>
                      <select
                        value={snoozeMonths}
                        onChange={(e) => setSnoozeMonths(e.target.value)}
                        className="h-9 rounded-lg bg-slate-50 border border-slate-200 px-2 text-sm outline-none"
                      >
                        <option value="1">1 month</option>
                        <option value="3">3 months</option>
                        <option value="6">6 months</option>
                      </select>
                    </div>

                    <textarea
                      value={snoozeReason}
                      onChange={(e) => setSnoozeReason(e.target.value)}
                      placeholder="Reason (required) — e.g. Client asked to be contacted after 3 months"
                      rows={2}
                      className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-sm outline-none resize-none"
                    />

                    <div className="flex gap-2 mt-3">
                      <button
                        disabled={snoozing}
                        onClick={submitSnooze}
                        className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-800 text-white disabled:opacity-60"
                      >
                        {snoozing ? "Snoozing..." : "Confirm Snooze"}
                      </button>
                      <button
                        disabled={snoozing}
                        onClick={() => {
                          setSnoozeFormOpen(false);
                          setSnoozeReason("");
                        }}
                        className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 disabled:opacity-60"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setSnoozeFormOpen(true)}
                    className="w-full flex items-center justify-center gap-2 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    😴 Snooze this lead
                  </button>
                )}
              </div>
            )
          )}

          {!isTerminal && !loadingTransfer && (
            <div className="rounded-2xl bg-white border border-slate-100 shadow-md p-5">
              {pendingTransfer ? (
                <div>
                  <p className="text-sm font-bold text-slate-800 mb-1">🔀 Transfer requested</p>
                  <p className="text-xs text-slate-500">
                    Waiting for Admin to review
                    {pendingTransfer.reason && (
                      <> — <span className="italic">&ldquo;{pendingTransfer.reason}&rdquo;</span></>
                    )}
                    .
                  </p>
                </div>
              ) : transferFormOpen ? (
                <div>
                  <p className="text-sm font-bold text-slate-800 mb-3">Request Transfer</p>

                  <textarea
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                    placeholder="Reason (required) — e.g. Wrong project fit for this client"
                    rows={2}
                    className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-sm outline-none resize-none"
                  />

                  <div className="flex gap-2 mt-3">
                    <button
                      disabled={requestingTransfer}
                      onClick={submitTransferRequest}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-800 text-white disabled:opacity-60"
                    >
                      {requestingTransfer ? "Sending..." : "Send Request"}
                    </button>
                    <button
                      disabled={requestingTransfer}
                      onClick={() => {
                        setTransferFormOpen(false);
                        setTransferReason("");
                      }}
                      className="flex-1 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setTransferFormOpen(true)}
                  className="w-full flex items-center justify-center gap-2 h-10 rounded-xl text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200"
                >
                  🔀 Request Transfer
                </button>
              )}
            </div>
          )}

          {isTerminal ? (
            <div className="rounded-2xl bg-slate-100 p-4 text-sm text-slate-500 text-center">
              This lead is closed — no further updates possible.
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-slate-100 shadow-md p-5">
              <p className="text-sm font-bold text-slate-800 mb-3">Log Update</p>

              <div ref={statusPickerRef} className="flex flex-wrap gap-2 mb-4" data-testid="status-picker">
                {validNextStatuses.map((status) => (
                  <button
                    key={status}
                    onClick={() => setSelectedStatus(status === selectedStatus ? null : status)}
                    className={`text-[12px] font-semibold px-3 py-1.5 rounded-full border transition ${
                      selectedStatus === status
                        ? "bg-slate-800 text-white border-slate-800"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"
                    }`}
                  >
                    {LEAD_STATUS_DISPLAY[status].label}
                  </button>
                ))}
              </div>

              {selectedStatus && <HowDidYouTalk value={contactMethod} onChange={setContactMethod} />}

              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Add a note (optional)..."
                rows={3}
                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-sm outline-none resize-none"
              />

              {noteText.trim() && (
                <div className="flex items-center gap-2 mt-2">
                  <label className="text-xs text-slate-500 shrink-0">Remind me in</label>
                  <input
                    type="number"
                    min={1}
                    value={reminderValue}
                    onChange={(e) => setReminderValue(e.target.value)}
                    placeholder="—"
                    className="w-16 h-8 rounded-lg bg-slate-50 border border-slate-200 px-2 text-sm outline-none text-center"
                  />
                  <select
                    value={reminderUnit}
                    onChange={(e) => setReminderUnit(e.target.value as "hours" | "days" | "months")}
                    className="h-8 rounded-lg bg-slate-50 border border-slate-200 px-2 text-xs outline-none"
                  >
                    <option value="hours">Hours</option>
                    <option value="days">Days</option>
                    <option value="months">Months</option>
                  </select>
                </div>
              )}

              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                disabled={submitting || (confirmNoteOnly && !selectedStatus)}
                onClick={onLogUpdateClick}
                className="mt-4 w-full flex items-center justify-center gap-2 h-11 rounded-xl font-semibold text-slate-900 bg-gradient-to-r from-yellow-400 to-amber-500 shadow-[0_8px_20px_rgba(217,119,6,0.3)] disabled:opacity-60"
              >
                {submitting ? <Loader2 className="animate-spin" size={16} /> : <Send size={15} />}
                {submitting ? "Logging..." : "Log Update"}
              </motion.button>
              {confirmNoteOnly && !selectedStatus && !submitting && (
                <div
                  role="alertdialog"
                  aria-labelledby="note-only-title"
                  aria-describedby="note-only-body"
                  data-testid="note-only-confirm"
                  className="mt-3 rounded-2xl border border-[#e6d9bb] bg-[linear-gradient(180deg,#FBF9F4_0%,#F3ECDA_100%)] p-3.5 shadow-[0_8px_20px_-12px_rgba(125,96,40,.25)]"
                >
                  <p id="note-only-title" className="text-[14px] font-bold text-[#1e293b]">{NOTE_ONLY_CONFIRM.title}</p>
                  <p id="note-only-body" className="mt-1 text-[13px] leading-snug text-[#334155]">{NOTE_ONLY_CONFIRM.body}</p>
                  <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                    <button
                      type="button"
                      onClick={chooseResultInstead}
                      data-testid="note-only-choose"
                      className="h-11 rounded-xl bg-[#1e293b] px-3 text-[13px] font-bold text-white shadow-[inset_0_-2px_0_#D4AF37] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60"
                    >
                      {NOTE_ONLY_CONFIRM.choose}
                    </button>
                    <button
                      type="button"
                      onClick={saveNoteOnly}
                      data-testid="note-only-save"
                      className="h-11 rounded-xl border border-[#e6d9bb] bg-[#FFFDF8] px-3 text-[13px] font-bold text-[#7d6028] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60"
                    >
                      {NOTE_ONLY_CONFIRM.saveOnly}
                    </button>
                  </div>
                </div>
              )}
              {resultNudge && !submitting && (
                <p role="status" data-testid="result-nudge" className="mt-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[13px] font-semibold text-amber-800">
                  {RESULT_NUDGE}
                </p>
              )}
              {keptDraft && !submitting && (
                <button onClick={discardKeptUpdate} className="mt-2 w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800">
                  Discard kept update
                </button>
              )}
            </div>
          )}

          <LeadExtraDataSection leadId={lead.id} />

          <LeadProjectAssetsSection leadId={lead.id} leadMobile={lead.mobile} leadProject={lead.project} />

          <CostSheetSection leadId={lead.id} leadName={lead.name} leadMobile={lead.mobile} leadProject={lead.project} />

          <div>
            <p className="text-[10.5px] uppercase tracking-[0.25em] text-slate-400 font-bold mb-3">
              Your Notes
            </p>

            {loadingNotes ? (
              <p className="text-sm text-slate-400">Loading...</p>
            ) : notes.length === 0 ? (
              <p className="text-sm text-slate-400">No notes yet.</p>
            ) : (
              <div className="space-y-2.5">
                {notes.map((n) => (
                  <div key={n.id} className="rounded-xl bg-white border border-slate-100 p-3">
                    <p className="text-sm text-slate-700">{n.note}</p>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {new Date(n.created_at).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit"
                      })}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      </motion.div>
    </>
  );
}

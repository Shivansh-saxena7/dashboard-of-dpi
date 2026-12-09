"use client";
// WhatsApp actions for the Admin notification list (2026-12-03, v3: live counts). Admin pages only (the admin layout
// allows only admin / super_admin). Every message is the employee's pending work as it is NOW, from
// get_admin_employee_pending + lib/pendingGroups.ts (Employee Home helpers, each lead in one block only), never from
// old notifications: the "By employee" card, the queue and each row's WhatsApp button all open that employee's live
// message. If the live counts cannot be read, the buttons are disabled ("Live counts unavailable. Try again.").
// An employee on leave gets no message ("On leave", skipped by the queue). Pilot: "Selected employees only" queues
// only the chips the admin picks. Outside working hours the card warns before sending.
// "Open" (the one lead's full history, or the Admin leads list) and "WhatsApp opened ✓ time" (this browser only) stay.
// Numbers are never logged.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUpRight, Check, MessageCircle, Plus, RefreshCw, Send } from "lucide-react";
import WhatsAppSheet, { GREEN_BUTTON } from "@/components/WhatsAppSheet";
import LeadFullJourneyModal from "@/components/LeadFullJourneyModal";
import { useEmployeeWhatsapp } from "@/lib/useEmployeeWhatsapp";
import { useEmployeePending } from "@/lib/useEmployeePending";
import { pendingGroups } from "@/lib/pendingGroups";
import { messageFromSnapshot } from "@/lib/pendingFreshness";
import { INK, TEXT2 } from "@/lib/leadCardLook";

export type NotificationRow = { id: string | number; employee_id?: string | null; employee_name?: string | null; related_lead_id?: string | null };
export const LIVE_OFF = "Live counts unavailable. Try again.";
export const ON_LEAVE = "On leave";
export const UPDATING = "Updating counts...";
// Working hours for sending (IST): 9 AM to 8 PM; outside them the card shows a warning (sending still possible).
export const SEND_HOURS = { from: 9, to: 20 };
const OPENED_KEY = "admin-wa-opened:v1";
function readOpened(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(OPENED_KEY) || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}
const timeText = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const dayKey = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const isAfterHours = (now: number) => {
  const h = new Date(now + 5.5 * 3600e3).getUTCHours();
  return h < SEND_HOURS.from || h >= SEND_HOURS.to;
};

type Sheet = { employeeId: string; employeeName: string; message: string; key: string; queue?: number };

// Rows only give the employee (whose live message to open) and the lead for "Open"; counts never come from them.
export function useNotificationWhatsApp(): { rowActions: (item: NotificationRow) => ReactNode; bar: ReactNode; overlay: ReactNode } {
  const router = useRouter();
  const wa = useEmployeeWhatsapp();
  const live = useEmployeePending();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [journey, setJourney] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, number>>({});
  const [selectOnly, setSelectOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [afterHours, setAfterHours] = useState(false);
  useEffect(() => {
    setOpened(readOpened()); // after the first paint: no server / browser mismatch
    setAfterHours(isAfterHours(Date.now()));
  }, []);
  const markOpened = (key: string) => {
    const next = { ...readOpened(), [key]: Date.now() };
    try {
      localStorage.setItem(OPENED_KEY, JSON.stringify(next));
    } catch {
      /* this browser only; fine if it cannot remember */
    }
    setOpened(next);
  };

  // Live pending work per employee (count > 0 only), most pending first; on-leave employees shown but never sent to.
  const people = useMemo(() => {
    if (live.state !== "ok") return [] as { id: string; name: string; count: number; onLeave: boolean }[];
    const at = live.generatedAt ?? Date.now();
    return live.members
      .map((m) => ({ id: m.employee_id, name: m.name ?? "Employee", onLeave: m.on_leave, count: pendingGroups(m, live.calendar, at).reduce((s, g) => s + g.count, 0) }))
      .filter((p) => p.count > 0)
      .sort((a, b) => Number(a.onLeave) - Number(b.onLeave) || b.count - a.count || a.name.localeCompare(b.name));
  }, [live.members, live.state, live.calendar, live.generatedAt]);
  const byId = useMemo(() => new Map(live.members.map((m) => [m.employee_id, m])), [live.members]);
  // The queue: everyone with pending work who is not on leave, or only the selected chips in pilot mode.
  const queue = useMemo(() => people.filter((p) => !p.onLeave && (!selectOnly || selected.has(p.id))), [people, selectOnly, selected]);
  // Row state (enabled / "Nothing pending") from the counts on screen, as of their own read time.
  const liveMessage = (employeeId: string) => messageFromSnapshot(byId.get(employeeId), live.calendar, live.generatedAt ?? Date.now());
  // A tap re-reads the counts first when the last read is over a minute old; the message is built from that read.
  const openFor = async (employeeId: string, name: string, key: string, queueIndex?: number) => {
    if (live.refreshing) return;
    const snap = await live.ensureFresh();
    if (!snap) return; // the read failed: the bar shows "Live counts unavailable. Try again."
    const message = messageFromSnapshot(snap.members.find((x) => x.employee_id === employeeId), live.calendar, snap.generatedAt);
    if (message) setSheet({ employeeId, employeeName: name, message, key, queue: queueIndex });
  };
  const openQueue = (i: number) => {
    const p = queue[i];
    if (p) void openFor(p.id, p.name, `all:${p.id}:${dayKey()}`, i);
  };
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rowActions = (item: NotificationRow) => {
    if (!item.employee_id) return null;
    const has = wa.numbers.has(item.employee_id);
    const key = String(item.id);
    const lead = item.related_lead_id ?? null;
    const member = byId.get(item.employee_id);
    const message = live.state === "ok" ? liveMessage(item.employee_id) : "";
    const reason =
      live.state === "loading" ? "Loading live counts…" : live.refreshing ? UPDATING : live.state === "off" ? LIVE_OFF : member?.on_leave ? ON_LEAVE : wa.state === "off" ? "WhatsApp numbers are not set up yet" : !message ? "Nothing pending" : null;
    return (
      <div className="flex flex-wrap items-center gap-2 sm:justify-end" data-testid={`wa-row-${item.id}`}>
        <button type="button" onClick={() => (lead ? setJourney(lead) : router.push("/admin/leads"))} data-testid={`wa-open-item-${item.id}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
          <ArrowUpRight size={16} aria-hidden /> Open
        </button>
        <button type="button" disabled={reason !== null} data-testid={`wa-btn-${item.id}`} data-has-number={has ? "1" : "0"} title={reason ?? undefined}
          onClick={() => void openFor(item.employee_id!, member?.name ?? item.employee_name ?? "Employee", key)}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-[14px] font-bold disabled:cursor-not-allowed disabled:opacity-60 ${has && reason === null ? GREEN_BUTTON : "bg-white"}`}
          style={has && reason === null ? undefined : { color: "#166534", boxShadow: "inset 0 0 0 1px #c9ecd8" }}>
          {reason === UPDATING ? (
            <><RefreshCw size={16} className="animate-spin" aria-hidden /> {UPDATING}</>
          ) : reason === "Nothing pending" || reason === ON_LEAVE ? (
            <><Check size={16} aria-hidden /> {reason}</>
          ) : has ? (
            <><MessageCircle size={16} aria-hidden /> WhatsApp</>
          ) : (
            <><Plus size={16} aria-hidden /> Add number</>
          )}
        </button>
        {opened[key] && <span className="text-[12px] font-semibold text-[#166534]" data-testid={`wa-opened-${item.id}`}>WhatsApp opened ✓ {timeText(opened[key])}</span>}
      </div>
    );
  };

  const bar = (
    <section className="mb-4 rounded-[20px] bg-gradient-to-b from-[#FFFDF8] to-white p-4 sm:p-5" style={{ outline: "1px solid #e6d9bb", outlineOffset: -1 }} data-testid="wa-bar">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="flex items-center gap-2 text-[16px] font-bold" style={{ color: INK }}><MessageCircle size={18} className="text-[#16a34a]" aria-hidden /> WhatsApp by employee</h2>
        <button type="button" onClick={() => openQueue(0)} disabled={live.state !== "ok" || live.refreshing || wa.state !== "ok" || queue.length === 0} data-testid="wa-queue-start"
          className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-bold disabled:opacity-60 sm:w-auto ${GREEN_BUTTON}`}>
          <Send size={16} aria-hidden /> {live.refreshing ? UPDATING : `Start queue (${queue.length})`}
        </button>
      </div>
      {afterHours && (
        <p className="mt-2 flex items-center gap-2 rounded-xl bg-[#fff3dc] px-3 py-2 text-[13px] font-semibold text-[#92400e]" style={{ boxShadow: "inset 0 0 0 1px #fbe3b6" }} data-testid="wa-after-hours">
          <AlertTriangle size={15} aria-hidden /> It is outside working hours (9 AM to 8 PM). Messages now may disturb the team.
        </p>
      )}
      {live.state === "ok" && live.refreshing && <p className="mt-2 text-[13px] font-semibold" style={{ color: TEXT2 }} role="status" data-testid="wa-bar-updating">{UPDATING}</p>}
      {live.state === "loading" && <p className="mt-2 text-[13px] font-semibold" style={{ color: TEXT2 }} data-testid="wa-bar-loading">Loading live counts…</p>}
      {live.state === "off" && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[#92400e]" data-testid="wa-bar-off">
          {LIVE_OFF}
          <button type="button" onClick={() => void live.reload()} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-[13px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }} data-testid="wa-live-retry">
            <RefreshCw size={15} aria-hidden /> Try again
          </button>
        </p>
      )}
      {live.state === "ok" && wa.state === "off" && <p className="mt-2 text-[13px] font-semibold text-[#92400e]" data-testid="wa-numbers-not-set">WhatsApp numbers are not set up yet.</p>}
      {live.state === "ok" && people.length === 0 && <p className="mt-2 text-[13px] font-semibold text-[#166534]" data-testid="wa-bar-clear">Nothing pending for anyone right now.</p>}
      {people.length > 0 && (
        <>
          <label className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 text-[13.5px] font-semibold" style={{ color: TEXT2 }}>
            <input type="checkbox" checked={selectOnly} onChange={(e) => { setSelectOnly(e.target.checked); setSelected(new Set()); }} className="h-5 w-5 accent-[#16a34a]" data-testid="wa-select-only" />
            Selected employees only {selectOnly && <span className="tabular-nums" data-testid="wa-selected-count">({selected.size} selected)</span>}
          </label>
          <ul className="mt-2 flex flex-wrap gap-2.5" data-testid="wa-chips">
            {people.map((p) => {
              const k = `all:${p.id}:${dayKey()}`;
              const picked = selected.has(p.id);
              const qi = queue.findIndex((x) => x.id === p.id);
              return (
                <li key={p.id} className="min-w-0 max-w-full">
                  <button type="button" disabled={wa.state !== "ok" || p.onLeave || live.refreshing} data-testid={`wa-all-${p.id}`} aria-pressed={selectOnly ? picked : undefined} data-on-leave={p.onLeave ? "1" : "0"}
                    onClick={() => (selectOnly ? toggle(p.id) : void openFor(p.id, p.name, k, qi >= 0 ? qi : undefined))}
                    className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-[22px] px-3.5 py-1.5 text-left text-[13.5px] font-semibold leading-snug disabled:opacity-60 ${selectOnly && picked ? "bg-[#e2f7eb]" : "bg-white"}`}
                    style={{ color: TEXT2, boxShadow: `inset 0 0 0 ${selectOnly && picked ? "2px #16a34a" : "1px #e6d9bb"}` }}>
                    {opened[k] ? <Check size={15} className="shrink-0 text-[#16a34a]" aria-label="opened" /> : null}
                    <span className="min-w-0 break-words">{p.name}</span>
                    {p.onLeave ? (
                      <span className="shrink-0 rounded-full bg-[#fff3dc] px-2 py-0.5 text-[12px] font-bold text-[#92400e]" data-testid={`wa-leave-${p.id}`}>{ON_LEAVE}</span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-[#F3ECDA] px-2 py-0.5 text-[12.5px] font-bold tabular-nums" style={{ color: INK }}>{p.count}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );

  const overlay = (
    <>
      {sheet && (
        <WhatsAppSheet
          employeeName={sheet.employeeName}
          employeeId={sheet.employeeId}
          number={wa.numbers.get(sheet.employeeId)}
          state={wa.state}
          message={sheet.message}
          onSave={wa.save}
          onOpened={() => markOpened(sheet.key)}
          onClose={() => setSheet(null)}
          onNext={sheet.queue !== undefined && sheet.queue + 1 < queue.length ? () => openQueue(sheet.queue! + 1) : undefined}
          queueText={sheet.queue !== undefined ? `${sheet.queue + 1} of ${queue.length}` : undefined}
        />
      )}
      {journey && <LeadFullJourneyModal leadId={journey} onClose={() => setJourney(null)} />}
    </>
  );
  return { rowActions, bar, overlay };
}

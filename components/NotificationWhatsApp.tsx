"use client";
// WhatsApp actions for the Admin notification list (2026-12-03, v3: live counts). Admin pages only (the admin layout
// allows only admin / super_admin). Every message is the employee's pending work as it is NOW, from
// get_admin_employee_pending (lib/useEmployeePending.ts), never from old notifications: the "By employee" card, the
// queue and each row's WhatsApp button all open that employee's live message. If the live counts cannot be read, the
// buttons are disabled ("Live counts unavailable. Try again.") and nothing falls back to notification text.
// "Open" (the one lead's full history, or the Admin leads list) and "WhatsApp opened ✓ time" (this browser only) stay.
// Numbers are never logged.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, MessageCircle, Plus, RefreshCw, Send } from "lucide-react";
import WhatsAppSheet, { GREEN_BUTTON } from "@/components/WhatsAppSheet";
import LeadFullJourneyModal from "@/components/LeadFullJourneyModal";
import { useEmployeeWhatsapp } from "@/lib/useEmployeeWhatsapp";
import { pendingGroups, useEmployeePending } from "@/lib/useEmployeePending";
import { combinedMessage } from "@/lib/whatsappNotify";
import { INK, TEXT2 } from "@/lib/leadCardLook";

export type NotificationRow = { id: string | number; employee_id?: string | null; employee_name?: string | null; related_lead_id?: string | null };
export const LIVE_OFF = "Live counts unavailable. Try again.";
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

type Sheet = { employeeId: string; employeeName: string; message: string; key: string; queue?: number };

// Rows only give the employee (whose live message to open) and the lead for "Open"; counts never come from them.
export function useNotificationWhatsApp(): { rowActions: (item: NotificationRow) => ReactNode; bar: ReactNode; overlay: ReactNode } {
  const router = useRouter();
  const wa = useEmployeeWhatsapp();
  const live = useEmployeePending();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [journey, setJourney] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, number>>({});
  useEffect(() => setOpened(readOpened()), []); // after the first paint: no server / browser mismatch
  const markOpened = (key: string) => {
    const next = { ...readOpened(), [key]: Date.now() };
    try {
      localStorage.setItem(OPENED_KEY, JSON.stringify(next));
    } catch {
      /* this browser only; fine if it cannot remember */
    }
    setOpened(next);
  };

  // Live pending work per employee (count > 0 only), most pending first.
  const people = useMemo(() => {
    if (live.state !== "ok") return [] as { id: string; name: string; count: number }[];
    return live.members
      .map((m) => ({ id: m.employee_id, name: m.name ?? "Employee", count: pendingGroups(m, live.calendar).reduce((s, g) => s + g.count, 0) }))
      .filter((p) => p.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [live.members, live.state, live.calendar]);
  const byId = useMemo(() => new Map(live.members.map((m) => [m.employee_id, m])), [live.members]);
  // The message is built when the admin opens it: counts and the "as of" time are of that moment.
  const liveMessage = (employeeId: string) => {
    const m = byId.get(employeeId);
    return m ? combinedMessage(m.name, pendingGroups(m, live.calendar), Date.now()) : "";
  };
  const openFor = (employeeId: string, name: string, key: string, queue?: number) => {
    const message = liveMessage(employeeId);
    if (message) setSheet({ employeeId, employeeName: name, message, key, queue });
  };
  const openQueue = (i: number) => {
    const p = people[i];
    if (p) openFor(p.id, p.name, `all:${p.id}:${dayKey()}`, i);
  };

  const rowActions = (item: NotificationRow) => {
    if (!item.employee_id) return null;
    const has = wa.numbers.has(item.employee_id);
    const key = String(item.id);
    const lead = item.related_lead_id ?? null;
    const message = live.state === "ok" ? liveMessage(item.employee_id) : "";
    const reason =
      live.state === "loading" ? "Loading live counts…" : live.state === "off" ? LIVE_OFF : wa.state === "off" ? "WhatsApp numbers are not set up yet" : !message ? "Nothing pending" : null;
    return (
      <div className="flex flex-wrap items-center gap-2 sm:justify-end" data-testid={`wa-row-${item.id}`}>
        <button type="button" onClick={() => (lead ? setJourney(lead) : router.push("/admin/leads"))} data-testid={`wa-open-item-${item.id}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
          <ArrowUpRight size={16} aria-hidden /> Open
        </button>
        <button type="button" disabled={reason !== null} data-testid={`wa-btn-${item.id}`} data-has-number={has ? "1" : "0"} title={reason ?? undefined}
          onClick={() => openFor(item.employee_id!, byId.get(item.employee_id!)?.name ?? item.employee_name ?? "Employee", key)}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-[14px] font-bold disabled:cursor-not-allowed disabled:opacity-60 ${has && reason === null ? GREEN_BUTTON : "bg-white"}`}
          style={has && reason === null ? undefined : { color: "#166534", boxShadow: "inset 0 0 0 1px #c9ecd8" }}>
          {reason === "Nothing pending" ? (
            <><Check size={16} aria-hidden /> Nothing pending</>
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
        <button type="button" onClick={() => openQueue(0)} disabled={live.state !== "ok" || wa.state !== "ok" || people.length === 0} data-testid="wa-queue-start"
          className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-bold disabled:opacity-60 sm:w-auto ${GREEN_BUTTON}`}>
          <Send size={16} aria-hidden /> Start queue ({people.length})
        </button>
      </div>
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
        <ul className="mt-3 flex flex-wrap gap-2.5" data-testid="wa-chips">
          {people.map((p, i) => {
            const k = `all:${p.id}:${dayKey()}`;
            return (
              <li key={p.id} className="min-w-0 max-w-full">
                <button type="button" onClick={() => openQueue(i)} disabled={wa.state !== "ok"} data-testid={`wa-all-${p.id}`}
                  className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-[22px] bg-white px-3.5 py-1.5 text-left text-[13.5px] font-semibold leading-snug disabled:opacity-60" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                  {opened[k] ? <Check size={15} className="shrink-0 text-[#16a34a]" aria-label="opened" /> : null}
                  <span className="min-w-0 break-words">{p.name}</span>
                  <span className="shrink-0 rounded-full bg-[#F3ECDA] px-2 py-0.5 text-[12.5px] font-bold tabular-nums" style={{ color: INK }}>{p.count}</span>
                </button>
              </li>
            );
          })}
        </ul>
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
          onNext={sheet.queue !== undefined && sheet.queue + 1 < people.length ? () => openQueue(sheet.queue! + 1) : undefined}
          queueText={sheet.queue !== undefined ? `${sheet.queue + 1} of ${people.length}` : undefined}
        />
      )}
      {journey && <LeadFullJourneyModal leadId={journey} onClose={() => setJourney(null)} />}
    </>
  );
  return { rowActions, bar, overlay };
}

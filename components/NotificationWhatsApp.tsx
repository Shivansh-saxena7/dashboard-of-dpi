"use client";
// WhatsApp actions for the Admin notification list (2026-12-03). Admin pages only (the admin layout already allows
// only admin / super_admin). Per row: "Open" (the one lead's full history, or the Admin leads list) and a green
// "WhatsApp" (or "Add number") button that opens the preview sheet. A "By employee" card sends one combined message per
// employee, one by one ("Next"). "WhatsApp opened ✓ time" is remembered in this browser only.
// Counts come from the notifications already loaded on the page; no new query. Numbers are never logged.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, MessageCircle, Plus, Send } from "lucide-react";
import WhatsAppSheet, { GREEN_BUTTON } from "@/components/WhatsAppSheet";
import LeadFullJourneyModal from "@/components/LeadFullJourneyModal";
import { useEmployeeWhatsapp } from "@/lib/useEmployeeWhatsapp";
import { combinedMessage, employeeGroups, istDay, kindOf, messageFor, rowCount, type WaNotification } from "@/lib/whatsappNotify";
import { INK, TEXT2 } from "@/lib/leadCardLook";

const OPENED_KEY = "admin-wa-opened:v1";
function readOpened(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(OPENED_KEY) || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}
const timeText = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

type Sheet = { employeeId: string; employeeName: string; message: string; key: string; queue?: number };

export function useNotificationWhatsApp(notifications: WaNotification[]): { rowActions: (item: WaNotification) => ReactNode; bar: ReactNode; overlay: ReactNode } {
  const router = useRouter();
  const wa = useEmployeeWhatsapp();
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

  // "By employee": the newest day in the list (normally today), every employee with something that day.
  const day = notifications[0] ? istDay(notifications[0].created_at) : null;
  const people = useMemo(() => {
    if (!day) return [] as { id: string; name: string; count: number }[];
    const m = new Map<string, { id: string; name: string; count: number }>();
    for (const n of notifications) {
      if (!n.employee_id || istDay(n.created_at) !== day) continue;
      const p = m.get(n.employee_id) ?? { id: n.employee_id, name: n.employee_name ?? "Employee", count: 0 };
      p.count += 1;
      m.set(n.employee_id, p);
    }
    return Array.from(m.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [notifications, day]);
  const openAll = (i: number) => {
    const p = people[i];
    if (!p || !day) return;
    setSheet({ employeeId: p.id, employeeName: p.name, message: combinedMessage(p.name, employeeGroups(p.id, notifications, day), Date.now()), key: `all:${p.id}:${day}`, queue: i });
  };

  const rowActions = (item: WaNotification) => {
    if (!item.employee_id) return null;
    const has = wa.numbers.has(item.employee_id);
    const key = String(item.id);
    const lead = item.related_lead_id && kindOf(item.type) !== "general" ? item.related_lead_id : null;
    return (
      <div className="flex flex-wrap items-center gap-2 sm:justify-end" data-testid={`wa-row-${item.id}`}>
        <button type="button" onClick={() => (lead ? setJourney(lead) : router.push("/admin/leads"))} data-testid={`wa-open-item-${item.id}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
          <ArrowUpRight size={16} aria-hidden /> Open
        </button>
        <button type="button" disabled={wa.state !== "ok" || rowCount(item, notifications) === 0} data-testid={`wa-btn-${item.id}`} data-has-number={has ? "1" : "0"}
          onClick={() => {
            const message = messageFor(item.employee_name, kindOf(item.type), rowCount(item, notifications), lead, Date.now());
            if (message) setSheet({ employeeId: item.employee_id!, employeeName: item.employee_name ?? "Employee", message, key });
          }}
          title={wa.state === "off" ? "WhatsApp numbers are not set up yet" : undefined}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-[14px] font-bold disabled:cursor-not-allowed disabled:opacity-60 ${has ? GREEN_BUTTON : "bg-white"}`}
          style={has ? undefined : { color: "#166534", boxShadow: "inset 0 0 0 1px #c9ecd8" }}>
          {has ? <MessageCircle size={16} aria-hidden /> : <Plus size={16} aria-hidden />} {has ? "WhatsApp" : "Add number"}
        </button>
        {opened[key] && <span className="text-[12px] font-semibold text-[#166534]" data-testid={`wa-opened-${item.id}`}>WhatsApp opened ✓ {timeText(opened[key])}</span>}
      </div>
    );
  };

  const bar =
    people.length === 0 ? null : (
      <section className="mb-4 rounded-[20px] bg-gradient-to-b from-[#FFFDF8] to-white p-4 sm:p-5" style={{ outline: "1px solid #e6d9bb", outlineOffset: -1 }} data-testid="wa-bar">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-2 text-[16px] font-bold" style={{ color: INK }}><MessageCircle size={18} className="text-[#16a34a]" aria-hidden /> WhatsApp by employee</h2>
          <button type="button" onClick={() => openAll(0)} disabled={wa.state !== "ok"} data-testid="wa-queue-start"
            className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[14px] font-bold disabled:opacity-60 sm:w-auto ${GREEN_BUTTON}`}>
            <Send size={16} aria-hidden /> Start queue ({people.length})
          </button>
        </div>
        {wa.state === "off" && <p className="mt-2 text-[13px] font-semibold text-[#92400e]" data-testid="wa-bar-off">WhatsApp numbers are not set up yet.</p>}
        <ul className="mt-3 flex flex-wrap gap-2.5" data-testid="wa-chips">
          {people.map((p, i) => {
            const k = `all:${p.id}:${day}`;
            return (
              <li key={p.id} className="min-w-0 max-w-full">
                <button type="button" onClick={() => openAll(i)} disabled={wa.state !== "ok"} data-testid={`wa-all-${p.id}`}
                  className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-[22px] bg-white px-3.5 py-1.5 text-left text-[13.5px] font-semibold leading-snug disabled:opacity-60" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                  {opened[k] ? <Check size={15} className="text-[#16a34a]" aria-label="opened" /> : null}
                  <span className="min-w-0 break-words">{p.name}</span>
                  <span className="shrink-0 rounded-full bg-[#F3ECDA] px-2 py-0.5 text-[12.5px] font-bold tabular-nums" style={{ color: INK }}>{p.count}</span>
                </button>
              </li>
            );
          })}
        </ul>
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
          onNext={sheet.queue !== undefined && sheet.queue + 1 < people.length ? () => openAll(sheet.queue! + 1) : undefined}
          queueText={sheet.queue !== undefined ? `${sheet.queue + 1} of ${people.length}` : undefined}
        />
      )}
      {journey && <LeadFullJourneyModal leadId={journey} onClose={() => setJourney(null)} />}
    </>
  );
  return { rowActions, bar, overlay };
}

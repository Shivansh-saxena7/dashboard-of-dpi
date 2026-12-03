"use client";
// WhatsApp preview sheet for the Admin notification panel (2026-12-03): the employee's name + number, an editable
// message, "Open WhatsApp" (wa.me link in a new tab) and "Copy". Without a saved number it asks for one first (same
// validation as the Employees page) and then continues. In queue mode a "Next" button moves to the next employee.
// Admin pages only. Green action buttons, existing palette, 44px taps, English.
import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle, X } from "lucide-react";
import { displayNumber, normalizeWhatsApp, waLink } from "@/lib/whatsappNotify";
import type { WaState } from "@/lib/useEmployeeWhatsapp";
import { INK, MUTED, TEXT2 } from "@/lib/leadCardLook";

export const GREEN_BUTTON = "bg-gradient-to-br from-green-400 to-emerald-600 text-white shadow-[0_6px_16px_rgba(22,163,74,0.28)]";

export default function WhatsAppSheet({
  employeeName, employeeId, number, state, message, onSave, onOpened, onClose, onNext, queueText
}: {
  employeeName: string;
  employeeId: string;
  number: string | undefined;
  state: WaState;
  message: string;
  onSave: (items: { employee_id: string; number: string }[]) => Promise<{ ok: boolean; error?: string }>;
  onOpened: () => void;
  onClose: () => void;
  onNext?: () => void;
  queueText?: string;
}) {
  const [text, setText] = useState(message);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setText(message);
    setDraft("");
    setError(null);
    setCopied(false);
  }, [message, employeeId]);

  const saveNumber = async () => {
    const n = normalizeWhatsApp(draft);
    if (!n.ok) {
      setError(n.error);
      return;
    }
    setSaving(true);
    const r = await onSave([{ employee_id: employeeId, number: n.number }]);
    setSaving(false);
    if (!r.ok) setError(r.error ?? "Couldn't save. Please try again.");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="WhatsApp message" data-testid="wa-sheet" onClick={onClose}>
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[22px] bg-gradient-to-b from-[#FFFDF8] to-white p-5 shadow-2xl sm:rounded-[22px]" style={{ outline: "1px solid #e6d9bb" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#9c7a1f]">WhatsApp{queueText ? ` · ${queueText}` : ""}</p>
            <h2 className="mt-1 text-[18px] font-bold" style={{ color: INK }} data-testid="wa-name">{employeeName}</h2>
            {number && <p className="text-[14px] font-semibold tabular-nums" style={{ color: TEXT2 }} data-testid="wa-number">{displayNumber(number)}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}><X size={18} /></button>
        </div>

        {state === "off" ? (
          <p className="mt-4 rounded-xl bg-[#fff3dc] px-3 py-3 text-[13.5px] font-semibold" style={{ color: "#92400e", boxShadow: "inset 0 0 0 1px #fbe3b6" }} data-testid="wa-off">
            WhatsApp numbers are not set up yet. Please try again later.
          </p>
        ) : !number ? (
          <div className="mt-4" data-testid="wa-add">
            <label className="block text-[13px] font-semibold" style={{ color: TEXT2 }} htmlFor="wa-add-input">WhatsApp number</label>
            <div className="mt-1.5 flex gap-2">
              <span className="flex h-11 items-center rounded-xl bg-[#FBF9F4] px-3 text-[14px] font-semibold" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>+91</span>
              <input id="wa-add-input" inputMode="numeric" autoComplete="off" value={draft} onChange={(e) => { setDraft(e.target.value); setError(null); }} placeholder="10-digit number"
                className="h-11 min-w-0 flex-1 rounded-xl bg-white px-3 text-[15px] tabular-nums outline-none focus:ring-2 focus:ring-[#D4AF37]" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }} data-testid="wa-add-input" />
              <button type="button" onClick={saveNumber} disabled={saving} className={`inline-flex h-11 items-center rounded-xl px-4 text-[14px] font-bold disabled:opacity-70 ${GREEN_BUTTON}`} data-testid="wa-add-save">{saving ? "Saving…" : "Save"}</button>
            </div>
            {error && <p className="mt-2 text-[13px] font-semibold text-[#b42318]" role="alert" data-testid="wa-add-error">{error}</p>}
          </div>
        ) : (
          <>
            <label className="mt-4 block text-[13px] font-semibold" style={{ color: TEXT2 }} htmlFor="wa-text">Message</label>
            <textarea id="wa-text" value={text} onChange={(e) => setText(e.target.value)} rows={7} data-testid="wa-text"
              className="mt-1.5 w-full rounded-xl bg-white p-3 text-[14px] leading-6 outline-none focus:ring-2 focus:ring-[#D4AF37]" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }} />
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={waLink(number, text)} target="_blank" rel="noopener noreferrer" onClick={onOpened} data-testid="wa-open"
                className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-bold ${GREEN_BUTTON}`}>
                <MessageCircle size={17} aria-hidden /> Open WhatsApp
              </a>
              <button type="button" onClick={copy} data-testid="wa-copy" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
                {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </>
        )}
        {onNext && (
          <button type="button" onClick={onNext} data-testid="wa-next" className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-white text-[14px] font-semibold" style={{ color: INK, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>
            Next employee
          </button>
        )}
        <p className="mt-3 text-[12px]" style={{ color: MUTED }}>The message has counts and links only, never a customer&apos;s name or number.</p>
      </div>
    </div>
  );
}

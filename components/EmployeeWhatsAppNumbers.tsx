"use client";
// WhatsApp numbers on the Admin Employees page (2026-12-03): one box per employee with its own Save, and "Save all"
// for every changed box. 10 digits starting 6-9; +91 is added automatically; a clear English error otherwise.
// Admin pages only (the admin layout allows only admin / super_admin). Reads / writes only through the two admin-only
// functions (lib/useEmployeeWhatsapp.ts). Collapsed by default so the page stays as it was; numbers are never logged.
import { useMemo, useState } from "react";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useEmployeeWhatsapp } from "@/lib/useEmployeeWhatsapp";
import { normalizeWhatsApp } from "@/lib/whatsappNotify";
import { GREEN_BUTTON } from "@/components/WhatsAppSheet";
import { INK, MUTED, TEXT2 } from "@/lib/leadCardLook";

type Emp = { id: string; name?: string | null; is_active?: boolean | null };

export default function EmployeeWhatsAppNumbers({ employees }: { employees: Emp[] }) {
  const wa = useEmployeeWhatsapp();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const list = useMemo(() => [...employees].filter((e) => e.is_active !== false).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")), [employees]);
  const shown = (id: string) => drafts[id] ?? (wa.numbers.get(id)?.replace(/^91/, "") ?? "");
  const changed = list.filter((e) => drafts[e.id] !== undefined && drafts[e.id] !== (wa.numbers.get(e.id)?.replace(/^91/, "") ?? ""));

  const saveSome = async (ids: string[]) => {
    const items: { employee_id: string; number: string }[] = [];
    const errs: Record<string, string> = {};
    for (const id of ids) {
      const raw = shown(id).trim();
      if (!raw) {
        items.push({ employee_id: id, number: "" });
        continue;
      }
      const n = normalizeWhatsApp(raw);
      if (n.ok) items.push({ employee_id: id, number: n.number });
      else errs[id] = n.error;
    }
    setErrors((p) => ({ ...Object.fromEntries(Object.entries(p).filter(([k]) => !ids.includes(k))), ...errs }));
    if (Object.keys(errs).length > 0) {
      setNote("Some numbers are not valid. Please fix the boxes marked in red.");
      return;
    }
    if (items.length === 0) return;
    setBusy(true);
    const r = await wa.save(items);
    setBusy(false);
    if (!r.ok) {
      setNote(r.error ?? "Couldn't save. Please try again.");
      return;
    }
    setNote(`Saved ${items.length} ${items.length === 1 ? "number" : "numbers"}.`);
    setDrafts((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !ids.includes(k))));
    setSaved((p) => ({ ...p, ...Object.fromEntries(ids.map((id) => [id, true])) }));
  };

  return (
    <section className="mb-4 overflow-hidden rounded-[20px] bg-gradient-to-b from-[#FFFDF8] to-white" style={{ outline: "1px solid #e6d9bb", outlineOffset: -1 }} data-testid="wa-numbers">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="wa-numbers-toggle" className="flex min-h-14 w-full items-center justify-between gap-2 px-4 text-left sm:px-5">
        <span className="flex items-center gap-2 text-[16px] font-bold" style={{ color: INK }}>
          <MessageCircle size={18} className="text-[#16a34a]" aria-hidden /> WhatsApp numbers
          {wa.state === "ok" && <span className="text-[13px] font-semibold" style={{ color: TEXT2 }}>{wa.numbers.size} of {list.length} saved</span>}
        </span>
        <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} style={{ color: TEXT2 }} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-[#e6d9bb] p-4 sm:p-5">
          {wa.state === "loading" ? (
            <p className="text-[14px]" style={{ color: MUTED }}>Loading…</p>
          ) : wa.state === "off" ? (
            <p className="text-[14px] font-semibold text-[#92400e]" data-testid="wa-numbers-off">WhatsApp numbers are not set up yet. Please try again later.</p>
          ) : (
            <>
              <ul className="divide-y divide-[#e8edf3]">
                {list.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2 py-2.5" data-testid={`wa-num-row-${e.id}`}>
                    <span className="min-w-0 basis-full break-words text-[14.5px] font-semibold sm:min-w-[8rem] sm:flex-1 sm:basis-auto" style={{ color: INK }}>{e.name}</span>
                    <span className="flex h-11 items-center rounded-xl bg-[#FBF9F4] px-3 text-[14px] font-semibold" style={{ color: TEXT2, boxShadow: "inset 0 0 0 1px #e6d9bb" }}>+91</span>
                    <input inputMode="numeric" autoComplete="off" aria-label={`WhatsApp number for ${e.name ?? "employee"}`} value={shown(e.id)} data-testid={`wa-num-input-${e.id}`}
                      onChange={(ev) => { setDrafts((p) => ({ ...p, [e.id]: ev.target.value })); setSaved((p) => ({ ...p, [e.id]: false })); }}
                      placeholder="10-digit number" className="h-11 min-w-0 flex-1 rounded-xl sm:w-40 sm:flex-none bg-white px-3 text-[15px] tabular-nums outline-none focus:ring-2 focus:ring-[#D4AF37]"
                      style={{ color: INK, boxShadow: `inset 0 0 0 1px ${errors[e.id] ? "#b42318" : "#e6d9bb"}` }} />
                    <button type="button" onClick={() => saveSome([e.id])} disabled={busy || drafts[e.id] === undefined} data-testid={`wa-num-save-${e.id}`}
                      className={`inline-flex h-11 items-center rounded-xl px-4 text-[14px] font-bold disabled:opacity-50 ${GREEN_BUTTON}`}>{saved[e.id] ? "Saved ✓" : "Save"}</button>
                    {errors[e.id] && <p className="w-full text-[13px] font-semibold text-[#b42318]" role="alert" data-testid={`wa-num-error-${e.id}`}>{errors[e.id]}</p>}
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => saveSome(changed.map((e) => e.id))} disabled={busy || changed.length === 0} data-testid="wa-num-save-all"
                  className={`inline-flex min-h-11 items-center rounded-xl px-5 text-[14px] font-bold disabled:opacity-50 ${GREEN_BUTTON}`}>Save all ({changed.length})</button>
                {note && <span className="text-[13px] font-semibold" style={{ color: TEXT2 }} data-testid="wa-num-note">{note}</span>}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

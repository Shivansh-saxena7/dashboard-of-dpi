// Mobile card list for admin / HR / Payroll tables (admin UI fix 4, 2026-12-10). Below md the table is hidden and each
// row shows as one card (primary field bold on top, the rest as "label: value", actions below at 44px); from md up the
// table stays exactly as it was. Display only: callers pass the same rows and the same handlers the table uses.
import type { ReactNode } from "react";

export function MobileCardList({ children, testId, empty }: { children: ReactNode; testId?: string; empty?: ReactNode }) {
  const list = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <div className="md:hidden" data-testid={testId}>
      {list.length === 0 && empty ? empty : <ul className="space-y-3">{children}</ul>}
    </div>
  );
}

export type CardField = [label: string, value: ReactNode];

export function MobileCard({ title, subtitle, chip, fields, actions, testId }: { title: ReactNode; subtitle?: ReactNode; chip?: ReactNode; fields: CardField[]; actions?: ReactNode; testId?: string }) {
  return (
    <li className="min-w-0 rounded-2xl border border-[#EBDDB4]/80 bg-white p-4 shadow-[0_2px_10px_rgba(15,23,42,0.05)]" data-testid={testId}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-[15px] font-bold leading-snug text-slate-800">{title}</p>
          {subtitle ? <p className="mt-0.5 break-words text-[12.5px] text-slate-500">{subtitle}</p> : null}
        </div>
        {chip ? <div className="shrink-0">{chip}</div> : null}
      </div>
      {fields.length > 0 && (
        <dl className="mt-3 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
          {fields.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-slate-500">{label}</dt>
              <dd className="min-w-0 break-words font-semibold text-slate-800">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {actions ? <div className="mt-3 flex flex-wrap gap-2 [&_button]:min-h-11 [&_a]:min-h-11">{actions}</div> : null}
    </li>
  );
}

// Gold-tint pill (Home v3 look) for neutral values.
export function GoldPill({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full bg-[#F3ECDA] px-2.5 py-1 text-[12px] font-bold text-slate-800">{children}</span>;
}

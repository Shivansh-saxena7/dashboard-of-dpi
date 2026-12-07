"use client";
// The one toast area for the whole app (2026-12-07). Every toast.success / toast.error / toast() call anywhere in
// the app shows here, so the close button and timings apply everywhere without touching the callers.
//   - a 44 px close (X) button on every toast; tap it and the toast goes away
//   - error toasts stay longer (9 s) than success/info (4 s) and still go away on their own
//   - hovering or focusing a toast (e.g. tabbing to its X) pauses every timer until the pointer/focus leaves
import { X } from "lucide-react";
import { resolveValue, toast as hotToast, ToastIcon, useToaster, type Toast } from "react-hot-toast";

export const TOAST_DURATION_MS = 4000;
export const ERROR_TOAST_DURATION_MS = 9000;

const BG: Record<string, string> = { success: "#16a34a", error: "#dc2626" };

export default function AppToaster() {
  const { toasts, handlers } = useToaster({
    duration: TOAST_DURATION_MS,
    error: { duration: ERROR_TOAST_DURATION_MS },
    loading: { duration: Infinity }
  });
  const { startPause, endPause } = handlers;
  const visible = toasts.filter((t) => t.visible);
  if (visible.length === 0) return null;
  return (
    <div
      data-testid="app-toaster"
      className="fixed right-3 top-3 z-[9999] flex w-[min(92vw,380px)] flex-col gap-2"
      onMouseEnter={startPause}
      onMouseLeave={endPause}
      onFocus={startPause}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) endPause();
      }}
    >
      {visible.map((t) => (
        <ToastRow key={t.id} t={t} />
      ))}
    </div>
  );
}

function ToastRow({ t }: { t: Toast }) {
  return (
    <div
      data-testid={`toast-${t.type}`}
      {...t.ariaProps}
      className="flex items-center gap-2 rounded-[14px] py-1.5 pl-4 pr-1 font-semibold text-white shadow-lg"
      style={{ background: BG[t.type] ?? "#0f172a", ...(t.style ?? {}) }}
    >
      {t.type !== "blank" && t.type !== "custom" && <ToastIcon toast={t} />}
      <div className="min-w-0 flex-1 py-2 text-sm leading-snug">{resolveValue(t.message, t)}</div>
      <button
        type="button"
        data-testid="toast-close"
        aria-label="Close"
        onClick={() => hotToast.dismiss(t.id)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <X size={18} aria-hidden />
      </button>
    </div>
  );
}

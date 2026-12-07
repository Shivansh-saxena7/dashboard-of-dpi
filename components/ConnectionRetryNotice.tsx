"use client";

import { useState } from "react";

// Shown by the Admin / HR / Payroll layouts when the access check could not reach the server even after one retry
// (lib/currentUser.ts withNetworkRetry). The employee stays on the page instead of being sent to /login.
// 2026-12-07: a 44px close (X) hides it until the next failed check mounts it again.
export default function ConnectionRetryNotice({ onRetry }: { onRetry: () => void }) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <div
      role="alert"
      data-testid="connection-retry-notice"
      className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 py-1 pl-4 pr-1 text-sm text-amber-900 shadow-lg"
    >
      <span className="flex-1">Connection problem. Could not check your access.</span>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 rounded-lg bg-amber-600 px-3 font-semibold text-white hover:bg-amber-700"
      >
        Retry
      </button>
      <button
        type="button"
        aria-label="Close"
        data-testid="connection-retry-close"
        onClick={() => setClosed(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-lg leading-none text-amber-900 hover:bg-amber-100"
      >
        ×
      </button>
    </div>
  );
}

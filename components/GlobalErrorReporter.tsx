"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/reportClientError";

// Mounted once in the root layout (2026-10-03): any uncaught exception
// or unhandled promise rejection on any page reaches
// system_anomaly_log instead of disappearing into the browser console.
export default function GlobalErrorReporter() {
  useEffect(() => {
    // "Script error." with no error object (2026-12-18): the browser hides errors of scripts from another site (an
    // extension, an in-app browser). Nothing in it can be acted on, so it is kept as info.
    const onError = (event: ErrorEvent) =>
      reportClientError("uncaught exception", event.error || event.message, !event.error && /^Script error\.?$/i.test(event.message || "") ? "info" : "error");
    const onRejection = (event: PromiseRejectionEvent) => reportClientError("unhandled promise rejection", event.reason);

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}

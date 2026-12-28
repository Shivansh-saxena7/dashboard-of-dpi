// Polling that stops while the tab is hidden (2026-12-07, egress). Runs `fn` every `ms` only while the page is
// visible; when the tab comes back it runs once at once (unless it ran less than `minGapMs` ago). Returns a cleanup.
// The first run is the caller's (call fn() yourself on mount, as before).
export const HEADER_POLL_MS = 15 * 60 * 1000; // egress (28 Dec): was 5 min; live realtime popups are not affected

export function startVisibleInterval(fn: () => void, ms: number, minGapMs = 30 * 1000): () => void {
  let last = Date.now();
  const run = () => {
    last = Date.now();
    fn();
  };
  const timer = setInterval(() => {
    if (typeof document === "undefined" || document.visibilityState === "visible") run();
  }, ms);
  const onVisible = () => {
    if (document.visibilityState === "visible" && Date.now() - last >= minGapMs) run();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

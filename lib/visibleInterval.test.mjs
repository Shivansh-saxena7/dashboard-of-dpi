// node lib/visibleInterval.test.mjs  — fake timers + fake document; no browser.
import assert from "node:assert/strict";

let now = 0;
const timers = [];
globalThis.Date.now = () => now;
globalThis.setInterval = (fn, ms) => { const t = { fn, ms, next: now + ms }; timers.push(t); return t; };
globalThis.clearInterval = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
const listeners = {};
globalThis.document = { visibilityState: "visible", addEventListener: (e, f) => (listeners[e] = f), removeEventListener: (e) => delete listeners[e] };
const advance = (ms) => { const end = now + ms; for (;;) { const t = timers.filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0]; if (!t) break; now = t.next; t.next += t.ms; t.fn(); } now = end; };
const setVisible = (v) => { document.visibilityState = v ? "visible" : "hidden"; listeners.visibilitychange?.(); };

const { startVisibleInterval, HEADER_POLL_MS } = await import("./visibleInterval.ts");
let runs = 0;
const stop = startVisibleInterval(() => runs++, HEADER_POLL_MS);
let n = 0;
assert.equal(HEADER_POLL_MS, 300000); n++;
advance(4 * 60e3); assert.equal(runs, 0, "nothing before 5 min"); n++;
advance(60e3); assert.equal(runs, 1, "runs at 5 min"); n++;
setVisible(false); advance(20 * 60e3); assert.equal(runs, 1, "no runs while hidden"); n++;
setVisible(true); assert.equal(runs, 2, "one run when the tab comes back"); n++;
setVisible(false); now += 10e3; setVisible(true); assert.equal(runs, 2, "no extra run if it just ran (<30 s)"); n++;
stop(); advance(60 * 60e3); setVisible(false); setVisible(true); assert.equal(runs, 2, "stopped: nothing more"); n++;
console.log(`visibleInterval: PASS ${n}`);

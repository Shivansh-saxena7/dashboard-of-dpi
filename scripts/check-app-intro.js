#!/usr/bin/env node
// App intro (2026-12-14): known answers + guards for the once-a-day cinematic intro (lib/appIntro.ts,
// components/AppIntro.tsx, public/intro/*). No network, no DB. Run in prebuild.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const problems = [];
require.extensions[".ts"] = (m, f) =>
  m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, f);
const A = require(path.join(root, "lib/appIntro.ts"));
const eq = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// IST day boundary: 18:29 UTC = 23:59 IST same day; 18:30 UTC = next IST day.
eq("istDayKey 23:59 IST", A.istDayKey(Date.UTC(2026, 11, 13, 18, 29)), "2026-12-13");
eq("istDayKey 00:00 IST", A.istDayKey(Date.UTC(2026, 11, 13, 18, 30)), "2026-12-14");
eq("play: new day", A.shouldPlayIntro("2026-12-13", "2026-12-14", false, false), true);
eq("play: never", A.shouldPlayIntro(null, "2026-12-14", false, false), true);
eq("play: same day", A.shouldPlayIntro("2026-12-14", "2026-12-14", false, false), false);
eq("play: automation", A.shouldPlayIntro(null, "2026-12-14", true, false), false);
eq("play: automation + test opt-in", A.shouldPlayIntro(null, "2026-12-14", true, true), true);
eq("play: test opt-in still once a day", A.shouldPlayIntro("2026-12-14", "2026-12-14", true, true), false);
eq("lite: 2 GB", A.isLowEndDevice(2, 8), true);
eq("lite: 4 cores", A.isLowEndDevice(8, 4), true);
eq("lite: unknown memory, 8 cores", A.isLowEndDevice(undefined, 8), false);
eq("lite: 4 GB, 8 cores", A.isLowEndDevice(4, 8), false);

// The inline boot script implements the same rule (executed against fake globals).
function runBoot(stored, webdriver, test, nowMs) {
  const store = { "dpi-intro-day": stored, "dpi-intro-test": test };
  const attrs = {};
  const g = {
    document: { documentElement: { setAttribute: (k, v) => (attrs[k] = v), removeAttribute: (k) => delete attrs[k] } },
    window: { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = v) } },
    navigator: { webdriver },
    setTimeout: () => 0,
    Date: class extends Date { static now() { return nowMs; } }
  };
  new Function("document", "window", "navigator", "setTimeout", "Date", A.APP_INTRO_BOOT)(g.document, g.window, g.navigator, g.setTimeout, g.Date);
  return { play: attrs["data-dpi-intro"] === "1", day: store["dpi-intro-day"] };
}
const now = Date.UTC(2026, 11, 14, 5, 0);
for (const [stored, wd, test] of [[null, false, null], ["2026-12-14", false, null], ["2026-12-13", false, null], [null, true, null], [null, true, "1"], ["2026-12-14", true, "1"]]) {
  const got = runBoot(stored, wd, test, now);
  const want = A.shouldPlayIntro(stored, "2026-12-14", wd, test === "1");
  if (got.play !== want) problems.push(`boot script disagrees with shouldPlayIntro for ${JSON.stringify([stored, wd, test])}`);
  if (want && got.day !== "2026-12-14") problems.push("boot script must save today's IST date when it plays");
}

// Wiring: root layout runs the boot script + cover in <head> and renders <AppIntro />.
const layout = read("app/layout.tsx");
for (const need of ['import AppIntro from "@/components/AppIntro";', "<AppIntro />", "__html: APP_INTRO_BOOT", "{APP_INTRO_COVER_CSS}", "suppressHydrationWarning"])
  if (!layout.includes(need)) problems.push("app/layout.tsx: missing " + need);
const lib = read("lib/appIntro.ts");
for (const need of ["INTRO_HARD_CAP_MS = 10_000", "catch(() => finish())", 'skip.textContent = "Skip"', "isLowEndDevice(nav.deviceMemory, nav.hardwareConcurrency)", "prefers-reduced-motion: reduce", "INTRO_COVER_FADE_MS = 400", 'root.setAttribute(INTRO_ATTR, "2")'])
  if (!lib.includes(need)) problems.push("lib/appIntro.ts: missing " + need);

// Flash fix: the cover is cream, sits just under the overlay, and has a fading "2" state.
if (!/body::after\{[^}]*background:#fffdf7/.test(A.APP_INTRO_COVER_CSS)) problems.push("cover must be the intro cream #fffdf7");
if (!A.APP_INTRO_COVER_CSS.includes('="2"] body::after{opacity:0')) problems.push("cover needs the fading state 2");
if (!A.APP_INTRO_BOOT.includes('setAttribute("data-dpi-intro","2")')) problems.push("boot safety timer must fade the cover, not cut it");

// Static assets: present, demo-only parts left out, no web-font fetch, no dark mode, 44px Skip, size budget.
const css = read("public/intro/app-loader.css");
const html = read("public/intro/intro.html");
for (const bad of ["DASHBOARD READY", "Replay", "<iframe", "<script", "data-m="]) if (html.includes(bad) || css.includes(bad)) problems.push("intro assets: demo-only part present: " + bad);
for (const need of ["Divya Padma", "Infosystem LLP", "Designed &amp; Developed by Shivansh Saxena", "dpi-loader__mark"]) if (!html.includes(need)) problems.push("intro.html: missing " + need);
if (/@import|fonts\.googleapis|fonts\.gstatic|https?:\/\//.test(css.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "").replace(/%22http:\/\/www\.w3\.org\/2000\/svg%22/g, ""))) problems.push("app-loader.css: no external fetches (fonts are embedded)");
if (/prefers-color-scheme:\s*dark/.test(css)) problems.push("app-loader.css: no dark mode");
if (!/\.dpi-loader__skip \{[^}]*min-height: 44px/.test(css)) problems.push("app-loader.css: Skip must be at least 44px tall");
if (!css.includes("--logo-url")) problems.push("app-loader.css: logo must come from --logo-url mask");
if (!fs.existsSync(path.join(root, "public/intro/logo.svg"))) problems.push("public/intro/logo.svg missing");
const total = ["app-loader.css", "intro.html", "logo.svg"].reduce((n, f) => n + fs.statSync(path.join(root, "public/intro", f)).size, 0);
if (total > 100 * 1024) problems.push(`public/intro: ${total} bytes, keep under 100 KB`);

if (problems.length) {
  console.error("check-app-intro FAILED:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("check-app-intro: all known answers and guards pass.");

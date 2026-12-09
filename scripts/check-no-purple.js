// No purple / violet / indigo / fuchsia in app code (2026-12-09, admin UI fix 1). Catches Tailwind colour classes
// (bg-/text-/border-/from-/... -purple-500 etc.), purple-family hex values and oklch() colours in the purple hue band.
// Files that still have some (hash-locked or employee-side, not yet approved for change) are listed in
// scripts/no-purple-baseline.json with their current count: the build fails if a count grows or a new file appears.
// Lower a count (or remove the file) when it is cleaned up.
const fs = require("fs");
const path = require("path");

const ROOTS = ["app", "components", "lib"];
const EXT = /\.(tsx?|jsx?|css)$/;
const PATTERNS = [
  /\b(?:[a-z-]+:)*(?:bg|text|border|from|to|via|ring|accent|fill|stroke|divide|outline|placeholder|decoration|shadow|caret)-(?:purple|violet|indigo|fuchsia)-\d{2,3}\b/g,
  /#(?:7c3aed|8b5cf6|6d28d9|a855f7|9333ea|6366f1|4f46e5|4338ca|a78bfa|c4b5fd|ede9fe|f5f3ff|e0e7ff|eef2ff|818cf8|c084fc|d946ef|5b21b6|7e22ce|c026d3|e879f9)\b/gi,
  // oklch(L C H): hue 265-330 with real chroma is the purple/violet/fuchsia band
  /oklch\(\s*[\d.]+%?\s+0?\.(?:0[4-9]|[1-9])\d*\s+(?:2(?:6[5-9]|[7-9]\d)|3[0-2]\d|330)(?:\.\d+)?/gi
];

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXT.test(e.name)) out.push(p.split(path.sep).join("/"));
  }
  return out;
}

const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, "no-purple-baseline.json"), "utf8"));
const problems = [];
const counts = {};
for (const root of ROOTS) {
  if (!fs.existsSync(root)) continue;
  for (const f of walk(root, [])) {
    const s = fs.readFileSync(f, "utf8");
    let n = 0;
    for (const re of PATTERNS) n += (s.match(re) || []).length;
    if (n === 0) continue;
    counts[f] = n;
    const allowed = baseline[f]?.count ?? 0;
    if (n > allowed) problems.push(`${f}: ${n} purple/violet/indigo/fuchsia colour(s) (allowed ${allowed})`);
  }
}
if (problems.length) {
  console.error("check-no-purple FAILED (use the Home v3 tokens: cream/gold, emerald/amber/red, slate; blue for links):");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
const left = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`check-no-purple: OK (${left} baselined use(s) left in ${Object.keys(counts).length} file(s))`);

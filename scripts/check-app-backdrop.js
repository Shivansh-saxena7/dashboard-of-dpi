// Guard for the app backdrop (2026-11-29): one fixed, non-clickable, print-hidden background behind every page, built
// from palette tokens only, small, no animation; page wrappers stay transparent so it shows. Run in prebuild.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const problems = [];

const src = read("components/AppBackdrop.tsx");
const ALLOWED = ["FBF9F4", "F4EFE3", "EFE6D2", "D4AF37", "fbe3b6", "F3ECDA", "9c7a1f"]; // backdrop palette tokens
const hexes = (src.match(/#[0-9a-fA-F]{6}\b/g) || []).map((h) => h.slice(1));
if (hexes.some((h) => !ALLOWED.includes(h))) problems.push("AppBackdrop: colours only from the palette tokens " + ALLOWED.join(", "));
for (const need of ["pointer-events-none", "fixed inset-0", "-z-10", "print:hidden", "aria-hidden"]) if (!src.includes(need)) problems.push("AppBackdrop: needs " + need);
if (/purple|violet|fuchsia|dark:|animate-|@keyframes|requestAnimationFrame|setInterval|<img|url\(\s*["']?https?:/.test(src)) problems.push("AppBackdrop: no purple/dark, no animation, no remote image");
if (Buffer.byteLength(src) > 20 * 1024) problems.push("AppBackdrop: must stay under 20 KB");

const layout = read("app/layout.tsx");
if (!layout.includes('import AppBackdrop from "@/components/AppBackdrop";') || !layout.includes("<AppBackdrop />")) problems.push("root layout: renders <AppBackdrop /> once");
for (const f of ["app/admin/layout.tsx", "app/coordinator/layout.tsx", "app/hr/layout.tsx", "app/payroll/layout.tsx"])
  if (/bg-\[#f4f8fc\]/.test(read(f))) problems.push(f + ": wrapper must stay transparent (no solid background over the backdrop)");

if (problems.length) {
  console.error("check-app-backdrop FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check-app-backdrop: OK (" + Buffer.byteLength(src) + " bytes)");

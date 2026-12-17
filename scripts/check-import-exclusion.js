#!/usr/bin/env node
// Import exclusion memory (2026-12-17): known answers for lib/importExclusionMemory.ts (browser-only, per login, never
// throws) and a static check that the import page reads/saves it without any DB or Edge Function change.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const { outputText } = ts.transpileModule(read("lib/importExclusionMemory.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
const M = { exports: {} };
new Function("module", "exports", "require", outputText)(M, M.exports, require);
const L = M.exports;

const problems = [];
const eq = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };

const s = mem();
eq("empty", L.readLastExcluded("u1", s), []);
eq("save", L.saveLastExcluded("u1", ["a", "b", "a", ""], s, 5), true);
eq("stored shape", JSON.parse(s.m.get(L.IMPORT_EXCLUSION_KEY)), { uid: "u1", ids: ["a", "b"], at: 5 });
eq("read same login", L.readLastExcluded("u1", s), ["a", "b"]);
eq("other login ignored", L.readLastExcluded("u2", s), []);
eq("no login", L.readLastExcluded(null, s), []);
eq("save empty list", L.saveLastExcluded("u1", [], s), true);
eq("empty remembered", L.readLastExcluded("u1", s), []);
s.setItem(L.IMPORT_EXCLUSION_KEY, "{bad json");
eq("bad json", L.readLastExcluded("u1", s), []);
s.setItem(L.IMPORT_EXCLUSION_KEY, JSON.stringify({ uid: "u1", ids: "x" }));
eq("bad ids", L.readLastExcluded("u1", s), []);
eq("blocked read", L.readLastExcluded("u1", broken), []);
eq("blocked save", L.saveLastExcluded("u1", ["a"], broken), false);
eq("no storage", L.readLastExcluded("u1", null), []);
eq("known only", L.knownExcluded(["a", "gone"], new Map([["a", "Rama"]])), ["a"]);

const page = read("app/admin/leads/import/page.tsx");
eq("page reads memory on load", /readLastExcluded\(session\?\.user\?\.id\)/.test(page), true);
eq("page saves only after a successful LEAD/AUTO import", /leadType === "LEAD" && assignMode === "AUTO" && saveLastExcluded\(session\.user\?\.id, excludedEmployeeIds\)/.test(page), true);
eq("new import pre-ticks the last list (no reset to [])", page.includes("setExcludedEmployeeIds(lastExcludedIds);") && !/startNewImport\(\)[\s\S]{0,600}setExcludedEmployeeIds\(\[\]\)/.test(page), true);
eq("note text", page.includes("Excluded last time:"), true);
eq("no purple / dark mode in the new code", !/purple|violet|indigo|\bdark:/.test(read("lib/importExclusionMemory.ts")), true);
eq("import request shape unchanged", page.includes('excluded_employee_ids: leadType === "LEAD" && assignMode === "AUTO" ? excludedEmployeeIds : []'), true);

if (problems.length) { console.error("check-import-exclusion FAILED:\n  " + problems.join("\n  ")); process.exit(1); }
console.log("check-import-exclusion: all known answers pass.");

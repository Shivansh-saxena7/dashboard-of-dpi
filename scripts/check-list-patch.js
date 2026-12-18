// Egress cut (2026-12-18): known answers + guards, run in prebuild. No DB, no network.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const problems = [];
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) problems.push(`${name}: got ${g}, want ${w}`);
};
const load = (p, supabase) => {
  const { outputText } = ts.transpileModule(read(p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, (m) => {
    if (m === "@/lib/supabase") return { supabase };
    throw new Error(`unexpected import ${m}`);
  });
  return mod.exports;
};

// 1) Which lead an event names
const lp = load("lib/listPatch.ts");
eq("leads event", lp.changedLeadId("leads", { new: { id: "a" } }), "a");
eq("history event", lp.changedLeadId("lead_history", { new: { id: "h", lead_id: "a" } }), "a");
eq("history event without lead", lp.changedLeadId("lead_history", { new: { id: "h" } }), null);
eq("delete / shortened event", [lp.changedLeadId("leads", { new: {} }), lp.changedLeadId("leads", null)], [null, null]);

// 2) Patching gives what a full read would give
const row = (id, day, status = "NEW") => ({ id, created_at: `2026-12-${String(day).padStart(2, "0")}T06:00:00+00:00`, status });
const list = [row("d", 9), row("c", 7), row("b", 5), row("a", 3)];
const short = (l) => l.map((x) => `${x.id}:${x.status}`).join(" ");
eq("changed row stays in place", short(lp.patchList(list, ["c"], [row("c", 7, "CONNECTED")])), "d:NEW c:CONNECTED b:NEW a:NEW");
eq("asked but not returned leaves", short(lp.patchList(list, ["c"], [])), "d:NEW b:NEW a:NEW");
eq("not asked is untouched", lp.patchList(list, ["x"], []), list);
eq("new row in created order", short(lp.patchList(list, ["n"], [row("n", 6)])), "d:NEW c:NEW n:NEW b:NEW a:NEW");
eq("newest first, oldest last", short(lp.patchList(list, ["n", "o"], [row("n", 12), row("o", 1)])), "n:NEW d:NEW c:NEW b:NEW a:NEW o:NEW");
eq("into an empty list", short(lp.patchList([], ["n"], [row("n", 6)])), "n:NEW");
eq("same row twice is added once", lp.patchList([], ["n"], [row("n", 6), row("n", 6)]).length, 1);
eq("list itself not changed", short(list), "d:NEW c:NEW b:NEW a:NEW");
// Random changes: patched list = full read, every time
let seed = 7;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
let shown = [];
let db = [];
for (let i = 0; i < 400; i++) {
  const ids = new Set();
  for (let k = 0; k <= rnd(4); k++) {
    const what = rnd(3);
    if (what === 0 || db.length === 0) {
      const id = `r${i}-${k}`;
      db.push({ id, created_at: new Date(Date.UTC(2026, 11, 1) + (rnd(100000) * 1000 + i * 7 + k) ).toISOString(), status: "NEW" });
      ids.add(id);
    } else {
      const at = rnd(db.length);
      ids.add(db[at].id);
      if (what === 1) db[at] = { ...db[at], status: `S${i}` };
      else db.splice(at, 1);
    }
  }
  db.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  shown = lp.patchList(shown, [...ids], db.filter((r) => ids.has(r.id)));
}
eq("400 random bursts: same list as a full read", short(shown), short(db));

(async () => {
  // 3) Settings: one request shared, remembered, failures not remembered
  let reads = 0;
  let answer = { data: { a: 1 }, error: null };
  const sb = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { reads += 1; return answer; } }) }) }) };
  let es = load("lib/engineSettings.ts", sb);
  const three = await Promise.all([es.readEngineSettings(), es.readEngineSettings(), es.readEngineSettings()]);
  await es.readEngineSettings();
  eq("settings: one request for four readers", [reads, three.map((x) => x.data.a)], [1, [1, 1, 1]]);
  const realNow = Date.now;
  Date.now = () => realNow() + es.ENGINE_SETTINGS_REMEMBER_MS + 1;
  await es.readEngineSettings();
  Date.now = realNow;
  eq("settings: asked again after 5 minutes", [reads, es.ENGINE_SETTINGS_REMEMBER_MS], [2, 300000]);
  reads = 0;
  es = load("lib/engineSettings.ts", sb);
  answer = { data: null, error: { message: "x" } };
  eq("settings: the error is passed on", (await es.readEngineSettings()).error, { message: "x" });
  answer = { data: { a: 2 }, error: null };
  eq("settings: a failure is not remembered", [(await es.readEngineSettings()).data.a, reads], [2, 2]);

  // 4) Header: one lookup per login
  let uid = "u1";
  let asked = [];
  let found = true;
  const sb2 = {
    auth: { getSession: async () => ({ data: { session: uid ? { user: { id: uid } } : null } }) },
    from: () => ({ select: () => ({ eq: (_c, v) => ({ single: async () => { asked.push(v); return { data: found ? { id: `e-${v}`, department: "sales", role: "employee" } : null }; } }) }) })
  };
  const hm = load("lib/headerMe.ts", sb2);
  found = false;
  eq("header: no row", await hm.loadMe(), null);
  found = true;
  asked = [];
  await Promise.all([hm.loadMe(), hm.loadMe(), hm.loadMe()]);
  await hm.loadMe();
  eq("header: one read for four callers, a miss is not remembered", asked, ["u1"]);
  uid = "u2";
  eq("header: another login is looked up again", (await hm.loadMe()).id, "e-u2");
  uid = null;
  eq("header: signed out = nobody", [await hm.loadMe(), asked], [null, ["u1", "u2"]]);

  // 5) Guards
  const header = read("components/Header.tsx");
  if (/auth\.getUser\(/.test(header) || (header.match(/await loadMe\(\);/g) || []).length !== 5) problems.push("Header: the five lookups go through loadMe()");
  if ((header.match(/if \(!employee( \|\| cancelled)?\) return;/g) || []).length < 4) problems.push("Header: no login = nothing loaded");
  const dl = read("components/DataList.tsx");
  for (const need of ["if (joinedOnce) schedule(null);", "ids.length > LIST_PATCH_MAX_IDS", "> LIST_FULL_RELOAD_MS", "changed.delete(goneId);", '.in("id", ids).limit(LIST_PATCH_MAX_IDS)'])
    if (!dl.includes(need)) problems.push(`DataList must include ${need}`);
  const ll = read("components/LeadList.tsx");
  if ((ll.match(/loadSlaBreachHistory\(\)/g) || []).length !== 3 || !ll.includes('if (activeTab === "HISTORY") loadSlaBreachHistory();')) problems.push("LeadList: history rows are read only for the open History tab");
  for (const f of ["lib/employeeCardMode.ts", "lib/adminCardMode.ts", "lib/useGivenLeadContext.ts", "lib/useReassignedJourney.ts"])
    if (!read(f).includes("readEngineSettings()") || read(f).includes('from("lead_engine_settings")')) problems.push(`${f}: settings through readEngineSettings()`);

  if (problems.length) {
    console.error("check-list-patch FAILED:\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log("check-list-patch: all known answers and guards pass.");
})();

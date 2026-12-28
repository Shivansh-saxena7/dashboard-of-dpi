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

  // 4b) Short reconnect (2026-12-26): light read, then only what differs; anything unclear = the whole list
  {
    const M = 60000;
    const at = (perf, wall) => ({ perf, wall });
    eq("gap < 15 min: light read", lp.reconnectNeedsFullRead(at(0, 1e12), at(14 * M, 1e12 + 14 * M)), false);
    eq("gap >= 15 min: whole list", lp.reconnectNeedsFullRead(at(0, 1e12), at(15 * M, 1e12 + 15 * M)), true);
    eq("break not measured: whole list", lp.reconnectNeedsFullRead(null, at(1, 1)), true);
    eq("phone clock moved back: whole list", lp.reconnectNeedsFullRead(at(0, 1e12), at(M, 1e12 - 3600e3)), true);
    eq("phone clock moved ahead: whole list", lp.reconnectNeedsFullRead(at(0, 1e12), at(M, 1e12 + 3 * 3600e3)), true);
    eq("steady clock stood still while asleep, wall clock 40 min: whole list", lp.reconnectNeedsFullRead(at(0, 1e12), at(2000, 1e12 + 40 * M)), true);
    eq("not a number: whole list", lp.reconnectNeedsFullRead(at(NaN, 1), at(1, 2)), true);
    eq("earlier mark wins (hidden before the channel dropped)", lp.earliestMark(at(50, 5), at(10, 1)).perf, 10);
    eq("one mark known", [lp.earliestMark(null, at(3, 3)).perf, lp.earliestMark(at(4, 4), null).perf, lp.earliestMark(null, null)], [3, 4, null]);

    const h = (o) => [{ id: "h", call_count: 1, last_activity_at: "t1", paused_until: null, pause_verified_at: null, ...o }];
    const list = [
      { id: "a", status: "CONNECTED", board_stage: "FOLLOW_UP", created_at: "3", lead_history: h({}) },
      { id: "b", status: "NEW", board_stage: "LEADS", created_at: "2", lead_history: h({}) },
      { id: "c", status: "NEW", board_stage: "LEADS", created_at: "1", lead_history: h({}) },
    ];
    const st = (id, o = {}, ho = {}) => ({ i: id, s: o.s ?? list.find((l) => l.id === id)?.status ?? "NEW", b: o.b ?? list.find((l) => l.id === id)?.board_stage ?? "LEADS", lead_history: [{ a: "t1", c: 1, p: null, v: null, h: "h", ...ho }] });
    const same = [st("a"), st("b"), st("c")];
    eq("nothing changed: nothing read", lp.leadsToReadAfterReconnect(list, same), []);
    eq("owner changed (lead gone from the light read): read it, the patch drops it", lp.leadsToReadAfterReconnect(list, [st("a"), st("c")]), ["b"]);
    eq("recycled / junk (gone): read it, the patch drops it", lp.leadsToReadAfterReconnect(list, [st("b"), st("c")]), ["a"]);
    eq("new lead assigned: read it", lp.leadsToReadAfterReconnect(list, [...same, st("n")]), ["n"]);
    eq("status / stage / activity / calls / pause changed: read those", lp.leadsToReadAfterReconnect(list, [st("a", { s: "NOT_INTERESTED" }), st("b", {}, { a: "t2" }), st("c", {}, { p: "x" })]), ["a", "b", "c"]);
    eq("fields the list does not show are not compared (Data list)", lp.leadsToReadAfterReconnect([{ id: "d", status: "NEW", board_stage: "LEADS", lead_history: [{ last_activity_at: "t1", call_count: 0 }] }], [{ i: "d", s: "NEW", b: "LEADS", lead_history: [{ a: "t1", c: 0 }] }]), []);
    eq("light read failed: whole list", [lp.leadsToReadAfterReconnect(list, null), lp.leadsToReadAfterReconnect(list, undefined)], [null, null]);
    eq("row without id / same id twice: whole list", [lp.leadsToReadAfterReconnect(list, [{ s: "NEW" }]), lp.leadsToReadAfterReconnect(list, [st("a"), st("a")])], [null, null]);
    eq("capped answer (3 pages, 3000 rows): whole list", lp.leadsToReadAfterReconnect([], Array.from({ length: 3000 }, (_, k) => st("x" + k))), null);
    eq("41 changed leads: whole list", lp.leadsToReadAfterReconnect([], Array.from({ length: 41 }, (_, k) => st("n" + k))), null);
    eq("40 changed leads: read the 40", lp.leadsToReadAfterReconnect([], Array.from({ length: 40 }, (_, k) => st("n" + k))).length, 40);
    // after the patch read, the list is what a full read would give: gone lead dropped, new lead in its place
    eq("patch after reconnect = full read", lp.patchList(list, ["b", "n"], [{ id: "n", created_at: "2.5" }]).map((l) => l.id), ["a", "n", "c"]);
  }

  // 4b) Cut 4 (27 Dec): kept list when coming back to the page
  {
    const m = (min) => ({ perf: min * 60000, wall: 1e12 + min * 60000 });
    const H = (id, hid) => ({ id, status: "NEW", board_stage: "LEADS", lead_history: [{ id: hid, last_activity_at: "t", call_count: 1 }] });
    const S = (id, hid) => ({ i: id, s: "NEW", b: "LEADS", lead_history: [{ a: "t", c: 1, h: hid }] });
    eq("same assignment: nothing to read", lp.leadsToReadAfterReconnect([H("a", "h1")], [S("a", "h1")]), []);
    eq("given away and back (new assignment): read it", lp.leadsToReadAfterReconnect([H("a", "h1")], [S("a", "h2")]), ["a"]);
    const now = 1e12 + 60 * 60000;
    lp.keepList("DATA:e1", [1, 2], m(10), now - 30 * 60000);
    eq("back after 5 min: kept list", (lp.takeKeptList("DATA:e1", m(15), now) || {}).rows, [1, 2]);
    eq("kept list is used once", lp.takeKeptList("DATA:e1", m(15), now), null);
    lp.keepList("DATA:e1", [1], m(10), now - 30 * 60000);
    eq("other employee / other list: nothing", [lp.takeKeptList("DATA:e2", m(11), now), lp.takeKeptList("LEAD:e1", m(11), now)], [null, null]);
    eq("back after 15 min: whole list", lp.takeKeptList("DATA:e1", m(25), now), null);
    lp.keepList("DATA:e1", [1], m(10), now - 120 * 60000);
    eq("last whole read 2 h old: whole list", lp.takeKeptList("DATA:e1", m(11), now), null);
    lp.keepList("DATA:e1", [1], m(10), now + 60000);
    eq("whole-read time in the future: whole list", lp.takeKeptList("DATA:e1", m(11), now), null);
    lp.keepList("DATA:e1", [1], null, now);
    eq("not in step at leaving: not kept", lp.takeKeptList("DATA:e1", m(11), now), null);
    lp.keepList("DATA:e1", [1], m(10), 0);
    eq("never read whole: not kept", lp.takeKeptList("DATA:e1", m(11), now), null);
    lp.keepList("DATA:e1", [1], m(10), now - 60000);
    lp.clearKeptLists();
    eq("logout clears kept lists", lp.takeKeptList("DATA:e1", m(11), now), null);
    eq("phone clock jumped back: whole list", (lp.keepList("DATA:e1", [1], m(10), now - 60000), lp.takeKeptList("DATA:e1", { perf: m(5).perf, wall: m(11).wall }, now)), null);
    const ok = { joined: true, loaded: true, pending: false, readsRunning: 0, lostAt: null, hiddenAt: null };
    eq("in step at leaving: now", lp.syncedAtOnLeave(ok, m(20)), m(20));
    eq("not joined / not loaded / event waiting / read running: not kept", [
      lp.syncedAtOnLeave({ ...ok, joined: false }, m(20)), lp.syncedAtOnLeave({ ...ok, loaded: false }, m(20)),
      lp.syncedAtOnLeave({ ...ok, pending: true }, m(20)), lp.syncedAtOnLeave({ ...ok, readsRunning: 1 }, m(20))], [null, null, null, null]);
    eq("realtime lost / page hidden before leaving: counted from then", [lp.syncedAtOnLeave({ ...ok, lostAt: m(3) }, m(20)), lp.syncedAtOnLeave({ ...ok, lostAt: m(8), hiddenAt: m(4) }, m(20))], [m(3), m(4)]);
  }

  // 4c) Egress B: light read in pages; A′: short keys back to the usual rows
  {
    const pages = (sizes, failAt = -1) => { const asked = []; return { asked, read: async (from, to) => { asked.push([from, to]); const i = asked.length - 1; if (i === failAt) return { data: null, error: { message: "x" } }; return { data: Array.from({ length: sizes[i] ?? 0 }, (_, k) => ({ i: `p${i}-${k}` })), error: null }; } }; };
    let p = pages([20]); eq("small list: one page", [(await lp.readStampPages(p.read)).length, p.asked], [20, [[0, 999]]]);
    p = pages([1000, 594]); eq("1,594 leads: two pages", [(await lp.readStampPages(p.read)).length, p.asked], [1594, [[0, 999], [1000, 1999]]]);
    p = pages([1000, 0]); eq("exactly 1,000: second page empty", (await lp.readStampPages(p.read)).length, 1000);
    p = pages([1000, 1000, 1000]); eq("3,000+ leads: whole list", await lp.readStampPages(p.read), null);
    p = pages([1000, 500], 1); eq("a page fails: whole list", await lp.readStampPages(p.read), null);
    const sk = load("lib/shortKeys.ts");
    eq("short select", sk.shortSelect([["i", "id"], ["n", "name"]], [["k", "call_count"]]), "i:id, n:name, lead_history!inner(k:call_count)");
    const full = { id: "a", name: "N", mobile: "9", source: "S", status: "NEW", board_stage: "LEADS", created_at: "t", lead_history: [{ id: "h", call_count: 2, assigned_at: "t1", first_call_at: null, first_whatsapp_at: null, outcome_at: null, last_activity_at: "t2", last_call_click_at: null }] };
    const short = { i: "a", n: "N", m: "9", o: "S", s: "NEW", b: "LEADS", c: "t", lead_history: [{ i: "h", k: 2, a: "t1", f: null, w: null, u: null, l: "t2", x: null }] };
    eq("short row back to the usual row (same keys, same order, nulls kept)", sk.expandRows([short], sk.DATA_LEAD_KEYS, sk.DATA_HISTORY_KEYS), [full]);
    eq("no rows / not an array", [sk.expandRows(null, sk.DATA_LEAD_KEYS, sk.DATA_HISTORY_KEYS), sk.expandRows([], sk.DATA_LEAD_KEYS, sk.DATA_HISTORY_KEYS)], [[], []]);
    const cols = (spec) => spec.map(([, c]) => c).sort().join(",");
    eq("Data spec = the old Data list columns", [cols(sk.DATA_LEAD_KEYS), cols(sk.DATA_HISTORY_KEYS)], ["board_stage,created_at,id,mobile,name,source,status", "assigned_at,call_count,first_call_at,first_whatsapp_at,id,last_activity_at,last_call_click_at,outcome_at"]);
    eq("short names unique", [new Set(sk.DATA_LEAD_KEYS.map(([k]) => k)).size, new Set(sk.DATA_HISTORY_KEYS.map(([k]) => k)).size], [7, 8]);
  }

  // 5) Guards
  const header = read("components/Header.tsx");
  if (/auth\.getUser\(/.test(header) || (header.match(/await loadMe\(\);/g) || []).length !== 5) problems.push("Header: the five lookups go through loadMe()");
  if ((header.match(/if \(!employee( \|\| cancelled)?\) return;/g) || []).length < 4) problems.push("Header: no login = nothing loaded");
  const dl = read("components/DataList.tsx");
  for (const need of ["if (reconnectNeedsFullRead(since, clockMark())) schedule(null);", "else void syncAfterShortReconnect();", "readStampPages((from, to) => stampQuery().order(\"id\").range(from, to))", "if (ids === null) void loadLeads();", "ids.length > LIST_PATCH_MAX_IDS", "> LIST_FULL_RELOAD_MS", "changed.delete(goneId);", "setLeads(expandDataRows(data));", "patchList(prev, ids, expandDataRows(data))", ".select(shortSelect(DATA_LEAD_KEYS, DATA_HISTORY_KEYS))", '.in("id", ids).limit(LIST_PATCH_MAX_IDS)', "const kept = takeKeptList(`DATA:${employeeId}`, clockMark());", "keepList(", "lead_history!inner(a:last_activity_at, c:call_count, h:id)"])
    if (!dl.includes(need)) problems.push(`DataList must include ${need}`);
  const ll = read("components/LeadList.tsx");
  for (const need of ["if (reconnectNeedsFullRead(since, clockMark())) scheduleReload(false, null);", "else void syncAfterShortReconnect();", "readStampPages((from, to) => stampQuery().order(\"id\").range(from, to))", "if (ids === null) void loadLeads();", "const kept = takeKeptList(`LEAD:${employeeId}`, clockMark());", "keepList(", "v:pause_verified_at, h:id)"])
    if (!ll.includes(need)) problems.push(`LeadList must include ${need}`);
  if ((ll.match(/loadSlaBreachHistory\(\)/g) || []).length !== 3 || !ll.includes('if (activeTab === "HISTORY") loadSlaBreachHistory();')) problems.push("LeadList: history rows are read only for the open History tab");
  for (const f of ["lib/employeeCardMode.ts", "lib/adminCardMode.ts", "lib/useGivenLeadContext.ts", "lib/useReassignedJourney.ts"])
    if (!read(f).includes("readEngineSettings()") || read(f).includes('from("lead_engine_settings")')) problems.push(`${f}: settings through readEngineSettings()`);

  if (problems.length) {
    console.error("check-list-patch FAILED:\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log("check-list-patch: all known answers and guards pass.");
})();

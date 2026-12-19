// Runs the real update-tracking-status source (and the real _shared/auth.ts) against a fake database: no login = 401,
// another employee's row = 403, own row or Admin = goes through. No network, no live data.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const ts = require("typescript");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const EMPLOYEES = [
  { id: "e1", auth_user_id: "u1", role: "employee" },
  { id: "e2", auth_user_id: "u2", role: "employee" },
  { id: "a1", auth_user_id: "ua", role: "admin" },
  { id: "s1", auth_user_id: "us", role: "super_admin" },
  { id: "h1", auth_user_id: "uh", role: "hr" }
];
let log, tracking;

function query(table) {
  const rows = table === "employees" ? EMPLOYEES : tracking;
  let patch = null, hit = rows;
  const q = {
    select: () => q,
    update: (p) => ((patch = p), q),
    eq: (c, v) => ((hit = hit.filter((r) => r[c] === v)), q),
    single: async () => (hit[0] ? { data: hit[0], error: null } : { data: null, error: { message: "no row" } }),
    then: (ok) => { if (patch) { log.push({ table, ids: hit.map((r) => r.id), patch }); hit.forEach((r) => Object.assign(r, patch)); } return ok({ data: hit, error: null }); }
  };
  log.push({ read: table });
  return q;
}
const anonClient = (_u, _k, o) => ({
  auth: { getUser: async () => {
    const id = { "Bearer t1": "u1", "Bearer t2": "u2", "Bearer ta": "ua", "Bearer ts": "us", "Bearer th": "uh", "Bearer tx": "nobody" }[o.global.headers.Authorization];
    return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: "bad jwt" } };
  } }
});

let handler;
function load(file) {
  const js = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  const req = (id) => {
    if (id.includes("std@")) return { serve: (h) => (handler = h) };
    if (id.includes("supabase-js")) return { createClient: anonClient };
    if (id.endsWith("monitoring.ts")) return { withMonitoring: (_n, h) => h, createMonitoredClient: () => ({ from: query }) };
    if (id.endsWith("auth.ts") || id.endsWith("cors.ts")) return load("supabase/functions/_shared/" + path.basename(id));
    throw new Error("unexpected import " + id);
  };
  new Function("require", "module", "exports", "Deno", js)(req, m, m.exports, { env: { get: () => "x" } });
  return m.exports;
}
load("supabase/functions/update-tracking-status/index.ts");

async function call(token, { method = "POST", body = { id: "r1", platform: "ig" } } = {}) {
  log = [];
  tracking = [{ id: "r1", employee_id: "e1", ig_done: false, fb_done: true }];
  const headers = token ? { Authorization: token } : {};
  const res = await handler(new Request("http://x/", { method, headers, ...(method === "POST" ? { body: body === null ? "" : JSON.stringify(body) } : {}) }));
  return { status: res.status, cors: res.headers.get("Access-Control-Allow-Origin"), writes: log.filter((l) => l.patch), reads: log.filter((l) => l.read === "tracking") };
}

(async () => {
  let n = 0;
  const expect = async (name, token, status, writes, opt) => {
    const r = await call(token, opt);
    assert.equal(r.status, status, name);
    assert.equal(r.writes.length > 0, writes, name + ": writes");
    assert.equal(r.cors, "*", name + ": the browser must be able to read the answer");
    if (status === 401) assert.equal(r.reads.length, 0, name + ": the row must not be read");
    n++;
  };
  await expect("no login", null, 401, false);
  await expect("no login, empty GET (the bots)", null, 401, false, { method: "GET" });
  await expect("no login, empty body", null, 401, false, { body: null });
  await expect("bad or public key as token", "Bearer sb_publishable_x", 401, false);
  await expect("login without an employee", "Bearer tx", 404, false);
  await expect("someone else's row", "Bearer t2", 403, false);
  await expect("HR, someone else's row", "Bearer th", 403, false);
  await expect("own row", "Bearer t1", 200, true);
  await expect("admin", "Bearer ta", 200, true);
  await expect("super admin", "Bearer ts", 200, true);
  await expect("unknown row", "Bearer t1", 404, false, { body: { id: "nope", platform: "ig" } });
  await expect("browser preflight", null, 200, false, { method: "OPTIONS" });

  const page = read("components/EmployeeDetails.tsx");
  assert.match(page, /authedFetch\(\s*"https:\/\/[^"]+\/functions\/v1\/update-tracking-status"/, "Mark Done must send the login");
  console.log(`check-tracking-status-auth: OK, ${n} cases`);
})().catch((e) => { console.error("check-tracking-status-auth FAILED:", e.message); process.exit(1); });

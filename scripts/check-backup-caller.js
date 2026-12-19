// Runs the real backup-to-google-sheets handler (with the real backupCaller.ts and auth.ts) against fakes: who may
// start a backup, and that a refused call touches no table, no Google request and no run log. No network, made-up keys.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const ts = require("typescript");
const { webcrypto } = require("crypto");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const b64 = (x) => Buffer.from(x).toString("base64url");

const KEY = "sb_secret_" + "made-up-key-for-this-test";
const OTHER = "sb_secret_" + "second-key-for-this-test";
const PEOPLE = {
  admin: { id: "a", role: "admin", is_active: true }, super: { id: "s", role: "super_admin", is_active: true },
  employee: { id: "e", role: "employee", is_active: true }, leader: { id: "t", role: "team_leader", is_active: true },
  coordinator: { id: "c", role: "sales_coordinator", is_active: true }, hr: { id: "h", role: "hr", is_active: true },
  leftAdmin: { id: "x", role: "admin", is_active: false }, nobody: null
};
let env, touched, handler, runs;

const db = () => ({
  from: (table) => {
    let by = null;
    const q = { select: () => q, eq: (c, v) => ((by = [c, v]), q), single: async () => {
      const hit = Object.entries(PEOPLE).find(([n, p]) => p && (by[0] === "id" ? p.id === by[1] : n === by[1]));
      return hit ? { data: hit[1], error: null } : { data: null, error: { message: "no row" } };
    }, insert: () => (touched.push("insert " + table), q) };
    if (table !== "employees") touched.push(table);
    return q;
  }
});
const loginClient = (_u, _k, o) => ({ auth: { getUser: async () => {
  const m = /^Bearer login-(\w+)$/.exec(o.global.headers.Authorization);
  return m && m[1] in PEOPLE ? { data: { user: { id: m[1] } }, error: null } : { data: { user: null }, error: { message: "bad jwt" } };
} } });

function load(file) {
  const js = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  const req = (id) => {
    if (id.includes("std@")) return { serve: (h) => (handler = h) };
    if (id.includes("supabase-js")) return { createClient: loginClient };
    if (id.endsWith("monitoring.ts")) return { withMonitoring: (_n, h) => h, createMonitoredClient: db };
    if (id.endsWith("loggedRun.ts")) return { runLogged: async () => { runs += 1; return { status: "SUCCESS", fields: {} }; } };
    if (id.endsWith("auth.ts") || id.endsWith("backupCaller.ts")) return load("supabase/functions/_shared/" + path.basename(id));
    if (id.includes("/lib/")) return {};
    throw new Error("unexpected import " + id);
  };
  const fetchFake = async (u) => { touched.push("fetch " + u); throw new Error("no network in this test"); };
  new Function("require", "module", "exports", "Deno", "fetch", "crypto", js)(req, m, m.exports, { env: { get: (k) => env[k] } }, fetchFake, webcrypto);
  return m.exports;
}

(async () => {
  const pair = () => webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const mine = await pair(), theirs = await pair();
  const jwk = { ...(await webcrypto.subtle.exportKey("jwk", mine.publicKey)), kid: "k1" };
  const token = async (claims, { by = mine, alg = "ES256", kid = "k1" } = {}) => {
    const head = `${b64(JSON.stringify({ alg, kid, typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
    const sig = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, by.privateKey, Buffer.from(head));
    return `${head}.${alg === "none" ? "" : b64(Buffer.from(sig))}`;
  };
  const later = Math.floor(Date.now() / 1000) + 300;
  env = { SUPABASE_URL: "http://x", SUPABASE_ANON_KEY: "sb_publishable_made_up", SUPABASE_SERVICE_ROLE_KEY: KEY, SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY, second: OTHER }), SUPABASE_JWKS: JSON.stringify({ keys: [jwk] }) };
  load("supabase/functions/backup-to-google-sheets/index.ts");

  let n = 0;
  const call = async (name, headers, want, { method = "POST", body = "{}" } = {}) => {
    touched = []; runs = 0;
    const res = await handler(new Request("http://x/", { method, headers, ...(method === "POST" ? { body } : {}) }));
    assert.equal(res.status, want, name);
    assert.equal(runs, want === 200 ? 1 : 0, `${name}: backup started`);
    if (want !== 200) assert.deepEqual(touched, [], `${name}: a refused call must touch nothing`);
    n++;
  };
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });
  const service = { role: "service_role", exp: later };
  // pg_cron: the three nightly bodies, whichever form the gateway passes on
  for (const body of ["{}", '{"part":2}', '{"part":3}']) {
    await call(`cron, key as sent ${body}`, bearer(KEY), 200, { body });
    await call(`cron, gateway token ${body}`, bearer(await token(service)), 200, { body });
  }
  await call("cron, key moved to apikey", { apikey: KEY }, 200);
  await call("cron, gateway token in sb-api-key", { ...bearer("sb_secret_changed"), "sb-api-key": await token(service) }, 200);
  await call("another current secret key", bearer(OTHER), 200);
  // people
  await call("admin", bearer("login-admin"), 200);
  await call("super admin", bearer("login-super"), 200);
  for (const who of ["employee", "leader", "coordinator", "hr", "leftAdmin"]) await call(who, bearer(`login-${who}`), 403);
  await call("login without an employee", bearer("login-nobody"), 403);
  // outside
  await call("no login", {}, 401);
  await call("no login, GET (the bots)", {}, 401, { method: "GET" });
  await call("no login, measure", {}, 401, { body: '{"measure":true}' });
  await call("employee, measure", bearer("login-employee"), 403, { body: '{"measure":true}' });
  await call("wrong token", bearer("not-a-login"), 401);
  await call("empty token", { Authorization: "Bearer " }, 401);
  await call("public key", { ...bearer(env.SUPABASE_ANON_KEY), apikey: env.SUPABASE_ANON_KEY }, 401);
  await call("almost the key", bearer(KEY.slice(0, -1) + "X"), 401);
  await call("start of the key", bearer(KEY.slice(0, 20)), 401);
  await call("forged: says minted", { ...bearer("sb_secret_guess"), "sb-api-key-compatibility": "minted" }, 401);
  await call("forged: signed by someone else", bearer(await token(service, { by: theirs })), 401);
  await call("forged: no signature", bearer(await token(service, { alg: "none" })), 401);
  await call("ours, but a person's role", bearer(await token({ role: "authenticated", exp: later })), 401);
  await call("ours, expired", bearer(await token({ role: "service_role", exp: later - 900 })), 401);
  // settings missing: never open
  env = { SUPABASE_URL: "http://x", SUPABASE_ANON_KEY: "sb_publishable_made_up" };
  await call("no keys set, no login", {}, 401);
  await call("no keys set, text undefined", bearer("undefined"), 401);
  env = { ...env, SUPABASE_SERVICE_ROLE_KEY: KEY, SUPABASE_SECRET_KEYS: "not json" };
  await call("cron, only the old setting readable", bearer(KEY), 200);

  const route = read("app/api/admin/trigger-backup/route.ts");
  assert(route.includes("Authorization: authHeader") && !route.includes("process.env.SUPABASE_SERVICE_ROLE_KEY"), "Trigger Now must pass on the admin's login");
  assert(route.includes('employee.role !== "super_admin"'), "Trigger Now must allow Super Admin");
  console.log(`check-backup-caller: OK, ${n} cases`);
})().catch((e) => { console.error("check-backup-caller FAILED:", e.message); process.exit(1); });

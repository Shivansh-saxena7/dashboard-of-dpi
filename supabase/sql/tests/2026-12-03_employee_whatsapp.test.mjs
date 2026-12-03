// SQL test harness for supabase/sql/2026-12-03_employee_whatsapp.sql (in-memory Postgres, no live DB). Fake data only.
// Not part of the build: PGlite is not a project dependency. Run from a folder that has it installed:
//   npm i @electric-sql/pglite@0.2.17 && node <this file> <migration.sql> <rollback.sql>
// is_admin() below is the live definition (pg_get_functiondef, 2026-11-27).
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
const [apply, rollback] = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8"));
for (const [n, s] of [["migration", apply], ["rollback", rollback]]) if (s.includes("\r")) throw new Error(n + " has CR");
const db = new PGlite();
const U = (c) => `00000000-0000-4000-8000-0000000000${c}`;
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table employees (id uuid primary key, auth_user_id uuid, name text, role text, is_active boolean);
insert into employees values ('${U("e1")}', '${U("a1")}', 'Fake Admin', 'admin', true), ('${U("e2")}', '${U("a2")}', 'Fake Boss', 'super_admin', true),
  ('${U("e3")}', '${U("a3")}', 'Fake Leader', 'team_leader', true), ('${U("e4")}', '${U("a4")}', 'Fake One', 'employee', true),
  ('${U("e5")}', '${U("a5")}', 'Fake Hr', 'hr', true), ('${U("e6")}', '${U("a6")}', 'Fake Gone', 'admin', false);
CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from employees
    where auth_user_id = auth.uid() and is_active and role in ('admin','super_admin')
  );
$function$;
grant usage on schema public to anon, authenticated;
grant select on employees to authenticated;
`);
const ok = [];
const eq = (n, a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${n}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  ok.push(n);
};
const refused = async (n, fn, code) => {
  try {
    await fn();
  } catch (e) {
    eq(n, e.code, code);
    return;
  }
  throw new Error(n + ": not refused");
};
await db.exec(apply);
await db.exec(apply);
ok.push("apply twice is safe");
const as = async (uid, sql, params = []) => {
  await db.exec(`reset role; select set_config('test.uid', '${uid}', false); set role authenticated;`);
  try {
    return (await db.query(sql, params)).rows[0];
  } finally {
    await db.exec("reset role");
  }
};
const set = (uid, items) => as(uid, "select set_admin_employee_whatsapp($1::jsonb) n", [JSON.stringify(items)]);
const get = async (uid) => (await as(uid, "select get_admin_employee_whatsapp() j")).j;
const E3 = U("e3"), E4 = U("e4");
// admin saves: 10 digits, +91 with spaces, 0-prefixed; super_admin reads the same
eq("admin saves two", (await set(U("a1"), [{ employee_id: E4, number: "98765 43210" }, { employee_id: E3, number: "+91 70000 11111" }])).n, 2);
eq("stored as 91 + 10 digits", (await get(U("a2"))).map((r) => r.whatsapp_number).sort(), ["917000011111", "919876543210"]);
eq("update + 0 prefix", (await set(U("a2"), [{ employee_id: E4, number: "08888877777" }])).n, 1);
eq("updated", (await get(U("a1"))).find((r) => r.employee_id === E4).whatsapp_number, "918888877777");
// invalid numbers refuse the whole call, nothing changes
for (const [why, num] of [["starts with 5", "5876543210"], ["9 digits", "987654321"], ["letters", "98765abcde"], ["13 digits", "9198765432101"]])
  await refused(`invalid (${why}) refused 22023`, () => set(U("a1"), [{ employee_id: E3, number: "9000000001" }, { employee_id: E4, number: num }]), "22023");
eq("nothing changed after a refused call", (await get(U("a1"))).find((r) => r.employee_id === E3).whatsapp_number, "917000011111");
await refused("unknown employee refused", () => set(U("a1"), [{ employee_id: U("ff"), number: "9876543210" }]), "22023");
await refused("not a list refused", () => set(U("a1"), { employee_id: E4 }), "22023");
// empty = remove
eq("empty removes", (await set(U("a1"), [{ employee_id: E3, number: "" }])).n, 1);
eq("removed", (await get(U("a1"))).length, 1);
// who may not
for (const [who, uid] of [["team_leader", "a3"], ["employee", "a4"], ["hr", "a5"], ["inactive admin", "a6"], ["no login", ""]]) {
  await refused(`${who}: get refused 42501`, () => get(uid ? U(uid) : ""), "42501");
  await refused(`${who}: set refused 42501`, () => set(uid ? U(uid) : "", [{ employee_id: E4, number: "9876543210" }]), "42501");
}
await refused("authenticated cannot read the table directly", async () => {
  await db.exec("set role authenticated");
  try { await db.query("select * from employee_whatsapp"); } finally { await db.exec("reset role"); }
}, "42501");
await refused("anon: no execute", async () => {
  await db.exec("set role anon");
  try { await db.query("select get_admin_employee_whatsapp()"); } finally { await db.exec("reset role"); }
}, "42501");
const defs = (await db.query("select proname, prosecdef, proconfig from pg_proc where proname in ('get_admin_employee_whatsapp','set_admin_employee_whatsapp') order by proname")).rows;
eq("security definer + search_path + 5 s", defs.map((d) => [d.proname, d.prosecdef, [...d.proconfig].sort()]), [
  ["get_admin_employee_whatsapp", true, ["search_path=public", "statement_timeout=5s"]],
  ["set_admin_employee_whatsapp", true, ["search_path=public", "statement_timeout=5s"]]
]);
eq("table has RLS on", (await db.query("select relrowsecurity r from pg_class where relname = 'employee_whatsapp'")).rows[0].r, true);
await db.exec(`delete from employees where id = '${E4}'`);
eq("deleting an employee deletes the number", (await db.query("select count(*)::int n from employee_whatsapp")).rows[0].n, 0);
await db.exec(rollback);
eq("rollback drops everything", (await db.query("select (select count(*)::int from pg_proc where proname like '%admin_employee_whatsapp') + (case when to_regclass('public.employee_whatsapp') is null then 0 else 1 end) n")).rows[0].n, 0);
console.log("PASS", ok.length);

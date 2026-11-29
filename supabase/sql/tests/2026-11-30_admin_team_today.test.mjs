// SQL test harness for supabase/sql/2026-11-30_admin_team_today.sql (in-memory Postgres, no live DB). Fake names only.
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
  ('${U("e5")}', '${U("a5")}', 'Fake Coord', 'sales_coordinator', true), ('${U("e6")}', '${U("a6")}', 'Fake Gone', 'employee', false);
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
create table leads (id uuid primary key default gen_random_uuid(), current_owner_id uuid, status text, merged_into_lead_id uuid, created_at timestamptz);
create table lead_history (id uuid primary key default gen_random_uuid(), lead_id uuid, employee_id uuid, is_active boolean, assigned_at timestamptz,
  last_call_click_at timestamptz, outcome_at timestamptz, last_activity_at timestamptz);
create table lead_notes (id uuid primary key default gen_random_uuid(), lead_id uuid, employee_id uuid, reminder_at timestamptz);
create table contact_click_log (id uuid primary key default gen_random_uuid(), employee_id uuid, click_type text, clicked_at timestamptz);
create table lead_activity_log (id uuid primary key default gen_random_uuid(), employee_id uuid, activity_type text, created_at timestamptz);
create table site_visits (id uuid primary key default gen_random_uuid(), event_type text, verified_at timestamptz, denied_at timestamptz);
grant usage on schema public to anon, authenticated;
`);
const E4 = U("e4"), E3 = U("e3");
// Clicks / results: today (1 min ago), yesterday before this time (1 day + 1 min ago), yesterday after this time (1 day - 1 min: not counted)
await db.exec(`
insert into contact_click_log (employee_id, click_type, clicked_at) values
  ('${E4}', 'CALL', now() - interval '1 minute'), ('${E4}', 'CALL', now() - interval '2 minutes'), ('${E4}', 'WHATSAPP', now() - interval '3 minutes'),
  ('${E4}', 'CALL', now() - interval '1 day 1 minute'), ('${E4}', 'CALL', now() - interval '23 hours 59 minutes'), ('${E3}', 'CALL', now() - interval '1 minute');
insert into lead_activity_log (employee_id, activity_type, created_at) values
  ('${E4}', 'STATUS_UPDATE', now() - interval '1 minute'), ('${E4}', 'BOARD_STAGE_MOVE', now() - interval '1 minute'), ('${E4}', 'STATUS_UPDATE', now() - interval '1 day 5 minutes');
`);
// Pending: lead A (tapped, no result) and C (an old result, then a new tap) are pending; B (result after the tap) and D (junk) are not
for (const [name, tap, out, status] of [["A", "now() - interval '10 minutes'", "null", "CONNECTED"], ["B", "now() - interval '10 minutes'", "now() - interval '5 minutes'", "CONNECTED"],
  ["C", "now() - interval '10 minutes'", "now() - interval '20 minutes'", "NOT_CONNECTED"], ["D", "now() - interval '10 minutes'", "null", "JUNK"]]) {
  await db.exec(`with l as (insert into leads (current_owner_id, status, created_at) values ('${E4}', '${status}', now() - interval '1 minute') returning id)
    insert into lead_history (lead_id, employee_id, is_active, assigned_at, last_call_click_at, outcome_at) select id, '${E4}', true, now() - interval '2 minutes', ${tap}, ${out} from l`);
}
await db.exec(`insert into leads (current_owner_id, status, created_at) values (null, 'NEW', now() - interval '1 day 2 minutes'), (null, 'JUNK', now() - interval '3 days');
insert into site_visits (event_type, verified_at, denied_at) values ('VISIT', null, null), ('BOOKED', null, null), ('BOOKED', now(), null), ('VISIT', null, now());`);
// Missed reminders (Employee Home v3): due yesterday IST (earliest per lead), lead still held, nothing done since.
// M1 missed; M2 acted after; M3 due today; M4 two reminders, acted after the earliest; M5 now held by someone else.
const Y = "(((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata')";
for (const [owner, rems, act] of [[E4, [`${Y} - interval '2 hours'`], "null"], [E4, [`${Y} - interval '3 hours'`], `${Y} - interval '1 hour'`],
  [E4, [`${Y} + interval '1 minute'`], "null"], [E4, [`${Y} - interval '5 hours'`, `${Y} - interval '1 hour'`], `${Y} - interval '2 hours'`], [E3, [`${Y} - interval '2 hours'`], "null"]]) {
  await db.exec(`with l as (insert into leads (current_owner_id, status, created_at) values ('${owner}', 'CONNECTED', now() - interval '5 days') returning id),
    h as (insert into lead_history (lead_id, employee_id, is_active, assigned_at, last_activity_at) select id, '${owner}', true, now() - interval '5 days', ${act} from l returning lead_id)
    insert into lead_notes (lead_id, employee_id, reminder_at) select lead_id, '${E4}', r from h, unnest(array[${rems.join(", ")}]::timestamptz[]) r`);
}
const before = (await db.query("select (select count(*) from leads) + (select count(*) from lead_history) + (select count(*) from contact_click_log) n")).rows[0].n;

const ok = [];
const eq = (n, a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${n}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  ok.push(n);
};
const refused = async (n, sql, code) => {
  try {
    await db.exec(sql);
  } catch (e) {
    eq(n, e.code, code);
    return;
  }
  throw new Error(n + ": not refused");
};
await db.exec(apply);
await db.exec(apply);
ok.push("apply twice is safe");
const as = async (uid) => {
  await db.exec(`reset role; select set_config('test.uid', '${uid}', false); set role authenticated;`);
  try {
    return (await db.query("select get_admin_team_today() j")).rows[0].j;
  } finally {
    await db.exec("reset role");
  }
};
for (const [who, uid, me] of [["admin", U("a1"), "Fake Admin"], ["super_admin", U("a2"), "Fake Boss"]]) {
  const j = await as(uid);
  eq(`${who}: own name for the greeting`, j.me, me);
  eq(`${who}: active employees and team leaders only`, j.members.map((m) => m.employee_id).sort(), [E3, E4].sort());
  const m = j.members.find((x) => x.employee_id === E4);
  eq(`${who}: calls today / yesterday up to now (CALL only)`, m.calls, [2, 1]);
  eq(`${who}: results today / yesterday (STATUS_UPDATE only)`, m.results, [1, 1]);
  eq(`${who}: pending = last tap with no result after it (A, C; not B; not junk D)`, m.pending, 2);
  eq(`${who}: missed reminders (M1 only)`, m.missed, 1);
  eq(`${who}: no names or numbers per member`, Object.keys(m).sort(), ["calls", "employee_id", "missed", "pending", "results"]);
  eq(`${who}: engine counts`, [j.engine.added, j.engine.assigned, j.engine.unowned], [[4, 1], [4, 0], 1]);
  eq(`${who}: to verify`, j.to_verify, { visits: 1, bookings: 1 });
}
for (const [who, uid] of [["team_leader", "a3"], ["employee", "a4"], ["sales_coordinator", "a5"], ["inactive", "a6"], ["no login", ""]]) {
  await refused(`${who}: refused 42501`, `select set_config('test.uid', '${uid ? U(uid) : ""}', false); set role authenticated; select get_admin_team_today()`, "42501");
  await db.exec("reset role");
}
await refused("anon: no execute", "set role anon; select get_admin_team_today()", "42501");
await db.exec("reset role");
const def = (await db.query("select prosecdef, provolatile, proconfig from pg_proc where proname = 'get_admin_team_today'")).rows[0];
eq("security definer, stable, search_path + 5 s timeout", [def.prosecdef, def.provolatile, [...def.proconfig].sort()], [true, "s", ["search_path=public", "statement_timeout=5s"]]);
const after = (await db.query("select (select count(*) from leads) + (select count(*) from lead_history) + (select count(*) from contact_click_log) n")).rows[0].n;
eq("read-only", after, before);
await db.exec(rollback);
eq("rollback drops the function", (await db.query("select count(*)::int n from pg_proc where proname = 'get_admin_team_today'")).rows[0].n, 0);
console.log("PASS", ok.length);

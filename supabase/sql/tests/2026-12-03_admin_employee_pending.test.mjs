// SQL test harness for supabase/sql/2026-12-03_admin_employee_pending.sql (in-memory Postgres, no live DB). Fake data.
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
create table leads (id uuid primary key default gen_random_uuid(), name text, mobile text, current_owner_id uuid, lead_type text, status text, board_stage text,
  sla_deadline timestamptz, recycle_count int default 0, is_personal_lead boolean default false, merged_into_lead_id uuid);
create table lead_history (id uuid primary key default gen_random_uuid(), lead_id uuid, employee_id uuid, is_active boolean, assigned_at timestamptz,
  last_call_click_at timestamptz, outcome_at timestamptz, last_activity_at timestamptz, call_count int default 0, first_call_at timestamptz,
  first_whatsapp_at timestamptz, paused_until timestamptz, pause_reason text);
create table lead_notes (id uuid primary key default gen_random_uuid(), lead_id uuid, employee_id uuid, reminder_at timestamptz);
create table employee_leave_periods (id uuid primary key default gen_random_uuid(), employee_id uuid, start_date date, end_date date);
grant usage on schema public to anon, authenticated;
create function is_lead_terminal(p_status text, p_board_stage text) returns boolean language sql immutable as $$
  select (p_status = 'CONVERTED' and p_board_stage = 'BOOKING') or p_status = 'JUNK'
$$;
create view stuck_leads as
 SELECT l.id AS lead_id, l.name AS lead_name, l.mobile, l.current_owner_id AS employee_id, lh.call_count, lh.last_call_click_at,
    EXTRACT(day FROM now() - lh.last_call_click_at)::integer AS days_since_last_attempt, lh.id AS lead_history_id
   FROM leads l
     JOIN lead_history lh ON lh.lead_id = l.id AND lh.is_active = true
  WHERE l.lead_type = 'LEAD'::text AND NOT is_lead_terminal(l.status, l.board_stage) AND l.status = 'NOT_CONNECTED'::text AND lh.call_count = 1 AND lh.last_call_click_at IS NOT NULL AND (now() - lh.last_call_click_at) >= '3 days'::interval;
`);
const E4 = U("e4"), E6 = U("e6");
const T = "(((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata')"; // today's IST start
let k = 0;
// owner, type, status, stage, history fields (SQL expressions), merged?, history owner (default = owner)
async function lead(o) {
  k += 1;
  const id = `10000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
  await db.exec(`insert into leads (id, name, mobile, current_owner_id, lead_type, status, board_stage, merged_into_lead_id)
    values ('${id}', 'Fake Customer ${k}', '90000000${String(k).padStart(2, "0")}', ${o.owner ? `'${o.owner}'` : "null"}, '${o.type ?? "LEAD"}', '${o.status ?? "NEW"}', '${o.stage ?? "LEADS"}', ${o.merged ? `'${U("ff")}'` : "null"});
    insert into lead_history (lead_id, employee_id, is_active, assigned_at, last_call_click_at, outcome_at, last_activity_at, call_count, first_call_at, paused_until, pause_reason)
    values ('${id}', '${o.hOwner ?? o.owner}', ${o.active ?? true}, ${o.assigned ?? "now() - interval '2 hours'"}, ${o.click ?? "null"}, ${o.outcome ?? "null"}, ${o.activity ?? "null"},
      ${o.calls ?? 0}, ${o.firstCall ?? "null"}, ${o.paused ?? "null"}, ${o.reason ? `'${o.reason}'` : "null"});`);
  return id;
}
// new leads: 2 untouched (one with activity 1 s after assignment = same moment), 1 called, 1 with activity later
const N1 = await lead({ owner: E4 });
await lead({ owner: E4, assigned: "now() - interval '1 hour'", activity: "now() - interval '1 hour' + interval '1 second'" });
await lead({ owner: E4, calls: 1, firstCall: "now() - interval '30 minutes'", status: "NOT_CONNECTED" });
await lead({ owner: E4, activity: "now() - interval '10 minutes'" });
// data: 1 untouched
const D1 = await lead({ owner: E4, type: "DATA" });
await lead({ owner: E4, type: "DATA", assigned: "now() - interval '10 days'" }); // old backlog: left out
// no result: tapped with no result (1), tapped then result (not), junk tapped (not)
const R1 = await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '1 hour'", click: "now() - interval '20 minutes'", outcome: "now() - interval '2 hours'", activity: "now() - interval '20 minutes'" });
await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '1 hour'", click: "now() - interval '20 minutes'", outcome: "now() - interval '10 minutes'", activity: "now() - interval '10 minutes'" });
await lead({ owner: E4, status: "JUNK", calls: 1, firstCall: "now() - interval '1 hour'", click: "now() - interval '20 minutes'", activity: "now() - interval '20 minutes'" });
// snooze ending today (1) and tomorrow (not); visit lock ending today (1) and in 3 days (not)
const S1 = await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '3 days'", outcome: "now() - interval '3 days'", activity: "now() - interval '3 days'", paused: `${T} + interval '20 hours'`, reason: "SNOOZE" });
await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '3 days'", outcome: "now() - interval '3 days'", activity: "now() - interval '3 days'", paused: `${T} + interval '30 hours'`, reason: "SNOOZE" });
await lead({ owner: E4, status: "CONNECTED", stage: "VISIT", calls: 1, firstCall: "now() - interval '3 days'", outcome: "now() - interval '3 days'", activity: "now() - interval '3 days'", paused: "now() - interval '1 minute'", reason: "VISIT_LOCK" }); // lock already ended
const V1 = await lead({ owner: E4, status: "CONNECTED", stage: "VISIT", calls: 1, firstCall: "now() - interval '3 days'", outcome: "now() - interval '3 days'", activity: "now() - interval '3 days'", paused: `${T} + interval '23 hours'`, reason: "VISIT_LOCK" });
await lead({ owner: E4, status: "CONNECTED", stage: "VISIT", calls: 1, firstCall: "now() - interval '3 days'", outcome: "now() - interval '3 days'", activity: "now() - interval '3 days'", paused: `${T} + interval '3 days'`, reason: "VISIT_LOCK" });
// reminders: today on F1 (due), yesterday on F2 with nothing since (missed), yesterday on F3 with activity after (not)
const F1 = await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '5 days'", outcome: "now() - interval '5 days'", activity: "now() - interval '5 days'" });
const F2 = await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '5 days'", outcome: "now() - interval '5 days'", activity: "now() - interval '5 days'" });
const F3 = await lead({ owner: E4, status: "CONNECTED", stage: "FOLLOW_UP", calls: 1, firstCall: "now() - interval '5 days'", outcome: "now() - interval '5 days'", activity: `${T} - interval '1 hour'` });
await db.exec(`insert into lead_notes (lead_id, employee_id, reminder_at) values ('${F1}', '${E4}', ${T} + interval '20 hours'), ('${F2}', '${E4}', ${T} - interval '3 hours'), ('${F3}', '${E4}', ${T} - interval '3 hours');`);
// not counted for anyone: gone to another employee (the old owner's history inactive), merged, a deactivated employee's lead
await lead({ owner: U("e3"), hOwner: E4, active: false });
await lead({ owner: E4, merged: true });
await lead({ owner: E6 });
const NC = (o) => lead({ owner: E4, status: "NOT_CONNECTED", calls: 1, firstCall: "now() - interval '5 days'", click: "now() - interval '4 days'", outcome: "now() - interval '4 days'", activity: "now() - interval '4 days'", ...o });
const A1 = await NC({});
await NC({ click: "now() - interval '1 day'", outcome: "now() - interval '1 day'", activity: "now() - interval '1 day'" }); // too recent
await NC({ calls: 2 }); // called again
await NC({ stage: "FOLLOW_UP" }); // follow-up set since
await NC({ paused: "now() + interval '1 day'", reason: "SNOOZE" }); // snoozed
await NC({ merged: true }); // merged
await NC({ status: "CONNECTED" }); // status changed
await db.exec(`insert into employee_leave_periods (employee_id, start_date, end_date) values ('${U("e3")}', (now() at time zone 'Asia/Kolkata')::date - 1, null), ('${E4}', (now() at time zone 'Asia/Kolkata')::date - 9, (now() at time zone 'Asia/Kolkata')::date - 2)`);
const before = (await db.query("select (select count(*) from leads) + (select count(*) from lead_history) + (select count(*) from lead_notes) n")).rows[0].n;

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
    return (await db.query("select get_admin_employee_pending() j")).rows[0].j;
  } finally {
    await db.exec("reset role");
  }
};
for (const [who, uid] of [["admin", U("a1")], ["super_admin", U("a2")]]) {
  const j = await as(uid);
  eq(`${who}: active employees and team leaders only (no deactivated, no coordinator)`, j.members.map((m) => m.employee_id).sort(), [U("e3"), E4].sort());
  const m = j.members.find((x) => x.employee_id === E4);
  eq(`${who}: not called again = the Work Report's stuck leads, still the employee's, not paused / moved / merged`, m.not_called_again, [A1]);
  eq(`${who}: no SQL copy of 'calls need a result' (the page uses the Employee Home helpers)`, m.no_result, undefined);
  eq(`${who}: sla row carries the last Call tap for that`, m.sla.find((r) => r[0] === R1)[12] !== null, true);
  eq(`${who}: new leads come from the page (Employee Home queue), not SQL`, m.new_leads, undefined);
  eq(`${who}: new untouched data records of the last 7 days only`, m.new_data, [D1]);
  eq(`${who}: reminders due in today's IST day, with the reminder time`, [m.due.length, m.due[0][0], typeof m.due[0][1]], [1, F1, "string"]);
  eq(`${who}: on leave (approved leave covering today)`, [m.on_leave, j.members.find((x) => x.employee_id === U("e3")).on_leave], [false, true]);
  eq(`${who}: employee name for the greeting`, m.name, "Fake One");
  eq(`${who}: missed yesterday, nothing since`, m.missed, [F2]);
  eq(`${who}: reminded = latest reminder already past (F2, F3), never a lead without a reminder`, [m.reminded.includes(F2), m.reminded.includes(F3), m.reminded.includes(N1), m.reminded.includes(R1)], [true, true, false, false]);
  eq(`${who}: snooze ends within today`, m.snooze, [S1]);
  eq(`${who}: visit lock still running and ending today (ended / later locks left out)`, m.visits, [V1]);
  eq(`${who}: sla rows = every active LEAD lead of the employee (not data, not merged, not moved away)`, m.sla.length, 21);
  eq(`${who}: sla row shape`, m.sla.find((r) => r[0] === N1).length, 15);
  eq(`${who}: no customer name or number anywhere`, /Fake Customer|900000/.test(JSON.stringify(j)), false);
  eq(`${who}: team leader with nothing`, j.members.find((x) => x.employee_id === U("e3")).not_called_again, []);
}
for (const [who, uid] of [["team_leader", "a3"], ["employee", "a4"], ["sales_coordinator", "a5"], ["inactive", "a6"], ["no login", ""]]) {
  await refused(`${who}: refused 42501`, `select set_config('test.uid', '${uid ? U(uid) : ""}', false); set role authenticated; select get_admin_employee_pending()`, "42501");
  await db.exec("reset role");
}
await refused("anon: no execute", "set role anon; select get_admin_employee_pending()", "42501");
await db.exec("reset role");
const def = (await db.query("select prosecdef, provolatile, proconfig from pg_proc where proname = 'get_admin_employee_pending'")).rows[0];
eq("security definer, stable, search_path + 5 s timeout", [def.prosecdef, def.provolatile, [...def.proconfig].sort()], [true, "s", ["search_path=public", "statement_timeout=5s"]]);
const after = (await db.query("select (select count(*) from leads) + (select count(*) from lead_history) + (select count(*) from lead_notes) n")).rows[0].n;
eq("read-only", after, before);
await db.exec(rollback);
eq("rollback drops the function", (await db.query("select count(*)::int n from pg_proc where proname = 'get_admin_employee_pending'")).rows[0].n, 0);
console.log("PASS", ok.length);

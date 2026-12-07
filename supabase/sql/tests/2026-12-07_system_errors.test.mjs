// SQL test harness for supabase/sql/2026-12-07_anomaly_resolve.sql and 2026-12-07_backup_run_log_started.sql
// (in-memory Postgres, no live DB, fake data). Not part of the build: PGlite is not a project dependency. Run from a
// folder that has it installed:
//   npm i @electric-sql/pglite@0.2.17 && node <this file> <anomaly.sql> <anomaly_rollback.sql> <backup.sql> <backup_rollback.sql>
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
const [ar, arRb, br, brRb] = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8"));
for (const s of [ar, arRb, br, brRb]) if (s.includes("\r")) throw new Error("file has CR");
const db = new PGlite();
let n = 0;
const ok = (cond, name) => { if (!cond) throw new Error("FAIL: " + name); n++; };
const one = async (q) => (await db.query(q)).rows[0];

await db.exec(`
create role anon; create role authenticated;
create schema cron;
create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
create table employees (id uuid primary key default gen_random_uuid(), name text);
create table cron_heartbeats (function_name text primary key, max_silence_minutes int, last_succeeded_at timestamptz);
create table system_anomaly_log (id uuid primary key default gen_random_uuid(), detected_at timestamptz default now(), source text, severity text, message text,
  context jsonb, reviewed boolean default false, reviewed_at timestamptz, reviewed_by uuid references employees(id), layer text, occurrence_count int default 1, last_seen_at timestamptz default now());
create table backup_run_log (id uuid primary key default gen_random_uuid(), run_at timestamptz default now(), status text, tabs_written int, tabs_created int,
  total_leads_backed_up int, discrepancies jsonb, error text, constraint backup_run_log_status_check check (status = any (array['SUCCESS','PARTIAL_FAILURE','FAILED'])));
insert into cron_heartbeats values ('sheets', 1500, now() - interval '1 hour'), ('dump', 1560, now() - interval '30 hours');
insert into system_anomaly_log (source, severity, message, last_seen_at) values
  ('cron-watchdog:sheets', 'error', 'old alert', now() - interval '3 hours'),   -- succeeded since -> auto-resolved
  ('cron-watchdog:sheets', 'error', 'new alert', now() - interval '10 minutes'), -- after the last success -> stays
  ('cron-watchdog:dump', 'error', 'still failing', now() - interval '2 hours'),  -- dump not succeeded since -> stays
  ('page:/x', 'error', 'old error', now() - interval '20 days'),                -- whole group 14+ days -> auto-resolved
  ('page:/y', 'warning', 'mixed old', now() - interval '20 days'),               -- same group seen recently -> stays
  ('page:/y', 'warning', 'mixed new', now() - interval '2 days');
`);

// anomaly_resolve
await db.exec(ar);
ok((await one("select count(*)::int c from cron.job where jobname = 'auto-resolve-anomalies-hourly' and schedule = '10 * * * *'")).c === 1, "cron job at :10");
ok((await one("select prosecdef from pg_proc where proname = 'auto_resolve_recovered_anomalies'")).prosecdef === true, "security definer");
ok((await one("select has_function_privilege('anon', 'public.auto_resolve_recovered_anomalies()', 'EXECUTE') a")).a === false, "anon cannot run it");
ok((await one("select has_function_privilege('authenticated', 'public.auto_resolve_recovered_anomalies()', 'EXECUTE') a")).a === false, "authenticated cannot run it");
const r = await one("select public.auto_resolve_recovered_anomalies() n");
ok(r.n === 2, "two rows resolved");
const open = (await db.query("select message from system_anomaly_log where not reviewed order by message")).rows.map((x) => x.message);
ok(JSON.stringify(open) === JSON.stringify(["mixed new", "mixed old", "new alert", "still failing"]), "the right rows stay open");
const res = (await db.query("select message, review_note, auto_resolved, reviewed_by from system_anomaly_log where reviewed order by message")).rows;
ok(res.length === 2 && res.every((x) => x.auto_resolved && x.reviewed_by === null), "auto_resolved, no reviewer");
ok(res.find((x) => x.message === "old alert").review_note.startsWith("Auto-resolved: sheets succeeded again at"), "watchdog note");
ok(res.find((x) => x.message === "old error").review_note === "Auto-resolved: not seen for 14+ days", "stale note");
ok((await one("select public.auto_resolve_recovered_anomalies() n")).n === 0, "second run changes nothing");
await db.exec("update system_anomaly_log set reviewed = true, reviewed_at = now(), review_note = 'checked by hand' where message = 'still failing'");
ok((await one("select review_note from system_anomaly_log where message = 'still failing'")).review_note === "checked by hand", "manual note column works");
await db.exec(arRb);
ok((await one("select count(*)::int c from information_schema.columns where table_name = 'system_anomaly_log' and column_name in ('review_note', 'auto_resolved')")).c === 0, "rollback: columns gone");
ok((await one("select count(*)::int c from cron.job")).c === 0, "rollback: job gone");
ok((await one("select count(*)::int c from pg_proc where proname = 'auto_resolve_recovered_anomalies'")).c === 0, "rollback: function gone");

// backup_run_log_started
let refused = false;
try { await db.exec("insert into backup_run_log(status) values ('STARTED')"); } catch { refused = true; }
ok(refused, "before: STARTED refused (the function then inserts the final row the old way)");
await db.exec(br);
const id = (await one("insert into backup_run_log(status) values ('STARTED') returning id")).id;
await db.exec(`update backup_run_log set status = 'SUCCESS', finished_at = now(), tabs_written = 18 where id = '${id}'`);
ok((await one(`select status, finished_at is not null f from backup_run_log where id = '${id}'`)).f === true, "STARTED -> SUCCESS with finished_at");
await db.exec("insert into backup_run_log(status) values ('STARTED')"); // a run that died midway
refused = false;
try { await db.exec("insert into backup_run_log(status) values ('RUNNING')"); } catch { refused = true; }
ok(refused, "other statuses still refused");
await db.exec(brRb);
ok((await one("select count(*)::int c from backup_run_log where status = 'STARTED'")).c === 0, "rollback: STARTED rows became FAILED");
ok((await one("select count(*)::int c from information_schema.columns where table_name = 'backup_run_log' and column_name = 'finished_at'")).c === 0, "rollback: finished_at gone");
console.log(`system errors SQL: PASS ${n}`);

-- Google Sheets backup run log: a STARTED row + finished_at (2026-12-07). DRAFT, apply only on a separate "haan".
-- Why: pg_net (cron) hangs up after 30 s; a run cut there left no row and no heartbeat (7 Dec). The new function code
-- (supabase/functions/backup-to-google-sheets, _shared/backgroundRun.ts) writes STARTED first and updates that row at
-- the end, so a run that dies midway stays visible as STARTED with no finished_at.
-- Additive: one nullable column; the status check gains 'STARTED' (all old values still allowed).
-- The function code works with or without this SQL (without it, it inserts the final row at the end as before).
-- Rollback: 2026-12-07_backup_run_log_started_rollback.sql.
begin;

alter table public.backup_run_log add column if not exists finished_at timestamptz;

alter table public.backup_run_log drop constraint if exists backup_run_log_status_check;
alter table public.backup_run_log add constraint backup_run_log_status_check
  check (status = any (array['SUCCESS'::text, 'PARTIAL_FAILURE'::text, 'FAILED'::text, 'STARTED'::text]));

commit;

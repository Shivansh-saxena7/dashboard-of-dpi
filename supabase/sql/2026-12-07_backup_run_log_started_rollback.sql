-- Rollback of 2026-12-07_backup_run_log_started.sql. A STARTED row left by a run that never finished becomes FAILED
-- (so the old check can come back); finished_at is dropped.
begin;

update public.backup_run_log set status = 'FAILED', error = coalesce(error, 'run did not finish (STARTED row, rolled back)')
where status = 'STARTED';

alter table public.backup_run_log drop constraint if exists backup_run_log_status_check;
alter table public.backup_run_log add constraint backup_run_log_status_check
  check (status = any (array['SUCCESS'::text, 'PARTIAL_FAILURE'::text, 'FAILED'::text]));

alter table public.backup_run_log drop column if exists finished_at;

commit;

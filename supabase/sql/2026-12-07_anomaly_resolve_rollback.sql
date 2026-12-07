-- Rollback of 2026-12-07_anomaly_resolve.sql: stop the job, drop the function and the two columns.
-- Rows it auto-resolved stay resolved (reviewed = true) - the old page already treats them as reviewed. To reopen them
-- too, run (before dropping the columns):
--   update public.system_anomaly_log set reviewed = false, reviewed_at = null where auto_resolved;
begin;

select cron.unschedule('auto-resolve-anomalies-hourly') where exists (select 1 from cron.job where jobname = 'auto-resolve-anomalies-hourly');
drop function if exists public.auto_resolve_recovered_anomalies();
alter table public.system_anomaly_log drop column if exists auto_resolved;
alter table public.system_anomaly_log drop column if exists review_note;

commit;

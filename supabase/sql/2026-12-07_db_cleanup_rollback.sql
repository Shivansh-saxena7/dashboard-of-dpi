-- Rollback of 2026-12-07_db_cleanup.sql: removes the daily purge job only.
-- The truncated net._http_response was a ~6-hour response cache: nothing to restore ("the table was empty").
-- Deleted cron run history (older than 14 days) cannot be restored.
begin;
select cron.unschedule('purge-cron-history-daily') where exists (select 1 from cron.job where jobname = 'purge-cron-history-daily');
commit;

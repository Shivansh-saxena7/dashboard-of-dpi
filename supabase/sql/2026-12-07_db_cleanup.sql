-- DB cleanup (2026-12-07), applied only on the user's "haan".
-- a) net._http_response: pg_net's own response cache (kept ~6 h, pg_net.ttl), read by nothing in this app (no code,
--    function, view or cron job reads it). Its file had grown to ~228 MB for ~66 live rows (bloat). TRUNCATE gives the
--    space back. Refuses to run if a request is queued or a response arrived in the last 60 s.
-- b) cron.job_run_details: run history older than 14 days deleted now, and a daily purge job
--    'purge-cron-history-daily' at 22:23 UTC = 03:53 IST (away from :00/:15/:30/:45 and :37).
-- NOT undoable for data: (a) is only a cache (rollback = "the table was empty"); (b) old run history is gone.
-- Rollback (job only): 2026-12-07_db_cleanup_rollback.sql. Changes the cron md5 baseline (one new job).
begin;

do $chk$ begin
  if (select count(*) from net.http_request_queue) > 0
     or exists (select 1 from net._http_response where created > now() - interval '60 seconds') then
    raise exception 'NET_BUSY: a pg_net request is in flight; try again in a minute';
  end if;
end $chk$;

truncate net._http_response;

delete from cron.job_run_details where end_time < now() - interval '14 days';

select cron.schedule('purge-cron-history-daily', '23 22 * * *',
  $job$delete from cron.job_run_details where end_time < now() - interval '14 days'$job$);

commit;

-- Backup cron call: pg_net timeout 30 s -> 100 s (user-approved, this job only). Runs take 18-29 s, so 30 s cut them
-- off; the function's own limit is 150 s. Changes nothing else in the command or schedule; no other job is touched.
-- Rollback: 2026-12-07_backup_cron_timeout_rollback.sql (back to 30000). Changes the cron md5 baseline.
begin;
do $c$
declare j bigint; cmd text;
begin
  select jobid, command into j, cmd from cron.job where jobname = 'backup-to-google-sheets-daily';
  if j is null then raise exception 'JOB_MISSING'; end if;
  if (length(cmd) - length(replace(cmd, 'timeout_milliseconds := 30000', ''))) / length('timeout_milliseconds := 30000') <> 1 then
    raise exception 'TIMEOUT_TEXT_NOT_FOUND_ONCE';
  end if;
  perform cron.alter_job(job_id := j, command := replace(cmd, 'timeout_milliseconds := 30000', 'timeout_milliseconds := 100000'));
end $c$;
commit;

-- Rollback: backup cron call timeout back to 30 s. Nothing else changes.
begin;
do $c$
declare j bigint; cmd text;
begin
  select jobid, command into j, cmd from cron.job where jobname = 'backup-to-google-sheets-daily';
  if j is null or position('timeout_milliseconds := 100000' in cmd) = 0 then raise exception 'NOTHING_TO_ROLL_BACK'; end if;
  perform cron.alter_job(job_id := j, command := replace(cmd, 'timeout_milliseconds := 100000', 'timeout_milliseconds := 30000'));
end $c$;
commit;

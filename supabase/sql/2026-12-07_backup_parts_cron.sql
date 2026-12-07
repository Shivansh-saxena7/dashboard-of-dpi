-- Sheets backup parts 2 and 3 (2026-12-07). Part 1 stays the existing job 'backup-to-google-sheets-daily'
-- (02:00 IST, body {} = part 1, unchanged). Two new jobs, same call (same URL, same key lookup, same 100 s timeout),
-- only the body differs:
--   backup-to-google-sheets-part2  '36 20 * * *' UTC = 02:06 IST  body {"part":2}
--   backup-to-google-sheets-part3  '42 20 * * *' UTC = 02:12 IST  body {"part":3}
-- Away from :00/:15/:30/:45 and :37 IST. Additive. Rollback: 2026-12-07_backup_parts_cron_rollback.sql
begin;
do $c$
declare cmd text;
begin
  select command into cmd from cron.job where jobname = 'backup-to-google-sheets-daily';
  if cmd is null or position('''{}''::jsonb' in cmd) = 0 or position('timeout_milliseconds := 100000' in cmd) = 0 then
    raise exception 'PART1_JOB_NOT_AS_EXPECTED';
  end if;
  if exists (select 1 from cron.job where jobname in ('backup-to-google-sheets-part2', 'backup-to-google-sheets-part3')) then
    raise exception 'PART_JOBS_ALREADY_EXIST';
  end if;
  perform cron.schedule('backup-to-google-sheets-part2', '36 20 * * *', replace(cmd, '''{}''::jsonb', '''{"part":2}''::jsonb'));
  perform cron.schedule('backup-to-google-sheets-part3', '42 20 * * *', replace(cmd, '''{}''::jsonb', '''{"part":3}''::jsonb'));
end $c$;
commit;

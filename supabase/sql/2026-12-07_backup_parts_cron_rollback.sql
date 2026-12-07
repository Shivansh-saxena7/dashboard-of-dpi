-- Rollback: removes the two part jobs. Part 1 (the original job) is untouched.
begin;
select cron.unschedule(jobname) from cron.job where jobname in ('backup-to-google-sheets-part2', 'backup-to-google-sheets-part3');
commit;

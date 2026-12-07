begin;
update backup_run_log set status = 'STARTED', error = null, finished_at = null where id = '0042886c-f214-4cd4-b9b1-0f1f60d94ca7' and error = 'CPU limit test, aborted';
commit;

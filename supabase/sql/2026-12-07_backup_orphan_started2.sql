-- Marks the second orphan STARTED row (7 Dec 17:40:07 IST, CPU-limit test, run cut off) as FAILED. Only that row, only
-- while still STARTED. Rollback: 2026-12-07_backup_orphan_started2_rollback.sql
begin;
update backup_run_log set status = 'FAILED', error = 'CPU limit test, aborted', finished_at = now()
 where id = '0042886c-f214-4cd4-b9b1-0f1f60d94ca7' and status = 'STARTED';
do $c$ begin
  if (select count(*) from backup_run_log where id = '0042886c-f214-4cd4-b9b1-0f1f60d94ca7' and status = 'FAILED') <> 1 then raise exception 'ORPHAN_ROW_NOT_UPDATED'; end if;
end $c$;
commit;

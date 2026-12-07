-- Marks the one orphan STARTED row (7 Dec 16:50:46 IST, background-version test, run cut off) as FAILED.
-- Touches only that row and only while it is still STARTED. Rollback: 2026-12-07_backup_orphan_started_rollback.sql
begin;
update backup_run_log
   set status = 'FAILED', error = 'background version test, aborted', finished_at = now()
 where id = '018ea882-10a0-49af-93cf-7191758d4cc6' and status = 'STARTED';
do $c$ begin
  if (select count(*) from backup_run_log where id = '018ea882-10a0-49af-93cf-7191758d4cc6' and status = 'FAILED') <> 1 then
    raise exception 'ORPHAN_ROW_NOT_UPDATED';
  end if;
end $c$;
commit;

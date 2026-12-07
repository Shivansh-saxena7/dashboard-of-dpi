-- Rollback: puts the orphan row back to STARTED (only if it still carries this file's note).
begin;
update backup_run_log set status = 'STARTED', error = null, finished_at = null
 where id = '018ea882-10a0-49af-93cf-7191758d4cc6' and error = 'background version test, aborted';
commit;

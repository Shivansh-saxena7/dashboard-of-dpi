-- Sheets backup in parts (2026-12-07): each part (1, 2, 3) writes its own backup_run_log row. Additive: one nullable
-- column; old rows stay NULL (= the old one-shot run). Rollback: 2026-12-07_backup_parts_rollback.sql
begin;
alter table backup_run_log add column if not exists part smallint;
commit;

begin;
alter table backup_run_log drop column if exists part;
commit;

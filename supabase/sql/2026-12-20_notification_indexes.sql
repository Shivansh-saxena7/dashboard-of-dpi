-- DRAFT, NOT APPLIED (2026-12-20, fix/system-errors-4). Apply only on the owner's "haan", away from a sweep and the :37 refresh.
-- Why: the bell count (employee_id, is_read) and the celebration catch-up (employee_id, type) read the whole notification
-- table on every page open; on a slow minute they hit the statement timeout (57014). Adds two indexes, changes no data.
-- Dry run on 20 Dec 2026 (rolled back): 961 blocks -> 5 / 3, build 162 ms, 648 kB. Writes to notification wait while it
-- builds; it gives up by itself after 2 s waiting for the lock or 10 s in all.
-- Rollback: 2026-12-20_notification_indexes_rollback.sql
begin;
set local lock_timeout = '2s';
set local statement_timeout = '10s';
create index if not exists notification_employee_is_read_idx on public.notification (employee_id, is_read);
create index if not exists notification_employee_type_idx on public.notification (employee_id, type);
commit;

begin;
set local lock_timeout = '2s';
drop index if exists public.notification_employee_is_read_idx;
drop index if exists public.notification_employee_type_idx;
commit;

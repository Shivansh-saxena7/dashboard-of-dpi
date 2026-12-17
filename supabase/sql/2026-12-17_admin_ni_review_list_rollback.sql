-- Rollback for 2026-12-17_admin_ni_review_list.sql (the function is new; nothing else changed).
drop function if exists public.admin_ni_review_list(int, int, uuid, text);

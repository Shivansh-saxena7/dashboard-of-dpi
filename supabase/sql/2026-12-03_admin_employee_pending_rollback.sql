-- ROLLBACK for 2026-12-03_admin_employee_pending.sql (DRAFT, NOT APPLIED). Drops the read-only function; the Admin
-- WhatsApp buttons then show "Live counts unavailable. Try again." (no message from old notifications). LF copy, dry
-- run first.
begin;

drop function if exists public.get_admin_employee_pending();

do $$
begin
  if exists (select 1 from pg_proc where proname = 'get_admin_employee_pending' and pronamespace = 'public'::regnamespace) then
    raise exception 'function still exists';
  end if;
end $$;

commit;

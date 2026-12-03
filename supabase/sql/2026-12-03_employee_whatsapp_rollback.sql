-- ROLLBACK for 2026-12-03_employee_whatsapp.sql (DRAFT, NOT APPLIED). Drops the two admin-only functions and the
-- numbers table (the saved WhatsApp numbers are lost; nothing else depends on them). The Admin notification page then
-- shows "Add number" disabled with a clear message. LF copy, dry run first.
begin;

drop function if exists public.set_admin_employee_whatsapp(jsonb);
drop function if exists public.get_admin_employee_whatsapp();
drop table if exists public.employee_whatsapp;

do $$
begin
  if exists (select 1 from pg_proc where proname in ('get_admin_employee_whatsapp', 'set_admin_employee_whatsapp') and pronamespace = 'public'::regnamespace)
     or to_regclass('public.employee_whatsapp') is not null then
    raise exception 'rollback incomplete';
  end if;
end $$;

commit;

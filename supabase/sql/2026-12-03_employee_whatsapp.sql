-- DRAFT, NOT APPLIED (2026-12-03, feature/admin-notification-whatsapp). Apply only on the owner's "haan", from an LF
-- copy (git cat-file -p), CR count 0, rolled-back dry run first, at least 2 minutes away from a sweep
-- (:00/:15/:30/:45 IST) and the perf refresh (:37 IST).
-- Why: Admin wants a WhatsApp button on each notification, so each employee needs a WhatsApp number. The employees
-- table has no phone column, and HR / payroll / coordinator roles can read employee rows through their own policies,
-- so a new column there would show every number to them. Instead the numbers live in their own table that nobody can
-- read or write directly; only two admin-only functions touch it:
--   get_admin_employee_whatsapp()          -> [{employee_id, whatsapp_number}] (active and inactive employees)
--   set_admin_employee_whatsapp(p_items)   p_items = [{employee_id, number}] (number null or "" = remove);
--                                          a number is 10 digits starting 6-9, stored as 91XXXXXXXXXX; returns the
--                                          number of rows saved; one bad item refuses the whole call (22023).
--   * SECURITY DEFINER, search_path pinned, refuse everyone except is_admin() (active admin / super_admin): 42501.
--   * statement_timeout 5 s. EXECUTE revoked from PUBLIC and anon, granted to authenticated only.
--   * Additive: one new table (RLS on, no policies, no grants), two functions. No existing table, policy or function
--     changes. Employees never see anyone's number (not even their own; nothing in the employee app reads it).
-- Rollback: 2026-12-03_employee_whatsapp_rollback.sql.
begin;

create table if not exists public.employee_whatsapp (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  whatsapp_number text not null check (whatsapp_number ~ '^91[6-9][0-9]{9}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.employee_whatsapp enable row level security;
revoke all on table public.employee_whatsapp from public, anon, authenticated;

create or replace function public.get_admin_employee_whatsapp()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
begin
  if not coalesce((select public.is_admin()), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('employee_id', w.employee_id, 'whatsapp_number', w.whatsapp_number) order by w.employee_id)
                   from employee_whatsapp w), '[]'::jsonb);
end;
$$;

create or replace function public.set_admin_employee_whatsapp(p_items jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  v_me uuid;
  v_item jsonb;
  v_emp uuid;
  v_raw text;
  v_num text;
  v_n integer := 0;
begin
  if not coalesce((select public.is_admin()), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'items must be a list of at most 500' using errcode = '22023';
  end if;
  select e.id into v_me from employees e where e.auth_user_id = auth.uid() limit 1;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_emp := nullif(v_item->>'employee_id', '')::uuid;
    if v_emp is null or not exists (select 1 from employees e where e.id = v_emp) then
      raise exception 'unknown employee' using errcode = '22023';
    end if;
    v_raw := regexp_replace(coalesce(v_item->>'number', ''), '[^0-9]', '', 'g');
    if v_raw = '' then
      delete from employee_whatsapp where employee_id = v_emp;
    else
      v_num := case when length(v_raw) = 12 and left(v_raw, 2) = '91' then v_raw
                    when length(v_raw) = 11 and left(v_raw, 1) = '0' then '91' || substr(v_raw, 2)
                    when length(v_raw) = 10 then '91' || v_raw
                    else null end;
      if v_num is null or v_num !~ '^91[6-9][0-9]{9}$' then
        raise exception 'invalid number' using errcode = '22023';
      end if;
      insert into employee_whatsapp (employee_id, whatsapp_number, updated_at, updated_by)
      values (v_emp, v_num, now(), v_me)
      on conflict (employee_id) do update set whatsapp_number = excluded.whatsapp_number, updated_at = now(), updated_by = v_me;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.get_admin_employee_whatsapp() from public;
revoke all on function public.get_admin_employee_whatsapp() from anon;
grant execute on function public.get_admin_employee_whatsapp() to authenticated;
revoke all on function public.set_admin_employee_whatsapp(jsonb) from public;
revoke all on function public.set_admin_employee_whatsapp(jsonb) from anon;
grant execute on function public.set_admin_employee_whatsapp(jsonb) to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.get_admin_employee_whatsapp()', 'EXECUTE')
     or has_function_privilege('anon', 'public.set_admin_employee_whatsapp(jsonb)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.employee_whatsapp', 'SELECT')
     or has_table_privilege('anon', 'public.employee_whatsapp', 'SELECT') then
    raise exception 'privileges not as intended';
  end if;
end $$;

commit;

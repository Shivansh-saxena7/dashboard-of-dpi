-- DRAFT, NOT APPLIED (2026-11-29, feature/admin-home-v3-ui). Apply only on the owner's "haan", from an LF copy
-- (git cat-file -p), CR count 0, rolled-back dry run first, at least 2 minutes away from a sweep (:00/:15/:30/:45 IST)
-- and the perf refresh (:37 IST).
-- Why: the Admin Home "Team live board" needs each field employee's numbers for today in ONE light call. The existing
-- get_employee_work_report is per employee and returns full lists with lead names and numbers (heavy, customer data,
-- and it has timed out once on an admin page). This read-only function returns counts only:
--   me             the caller's own name (the Home greeting, same as the header's "Welcome back, ...")
--   members[]      per active employee / team leader: calls (CALL clicks) and results (STATUS_UPDATE rows) today and
--                  yesterday up to the same time (the same definitions as the Home tiles and the work report), and
--                  pending = active assignments whose last Call tap has no result saved after it; missed = reminders
--                  due yesterday with nothing done since (Employee Home v3 definition).
--   engine         leads added today / yesterday so far, assignments today / yesterday so far, unowned open leads now
--   to_verify      visits and bookings waiting for an admin to verify
--   * SECURITY DEFINER, search_path pinned, refuses everyone except is_admin() (active admin / super_admin): 42501.
--   * Reads only; uses the (employee_id, clicked_at) / (employee_id, created_at) indexes; statement_timeout 5 s.
--   * EXECUTE revoked from PUBLIC and anon, granted to authenticated only. No table grant or policy changes.
-- Rollback: 2026-11-30_admin_team_today_rollback.sql.
begin;

create or replace function public.get_admin_team_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  v_now timestamptz := now();
  v_start timestamptz := ((v_now at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  v_ystart timestamptz := v_start - interval '1 day';
  v_ynow timestamptz := v_now - interval '1 day';
begin
  if not coalesce((select public.is_admin()), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'generated_at', v_now,
    'me', (select e.name from employees e where e.auth_user_id = auth.uid() and e.is_active limit 1),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_id', e.id,
        'calls', jsonb_build_array(
          (select count(*) from contact_click_log c where c.employee_id = e.id and c.click_type = 'CALL' and c.clicked_at >= v_start and c.clicked_at < v_now),
          (select count(*) from contact_click_log c where c.employee_id = e.id and c.click_type = 'CALL' and c.clicked_at >= v_ystart and c.clicked_at < v_ynow)),
        'results', jsonb_build_array(
          (select count(*) from lead_activity_log a where a.employee_id = e.id and a.activity_type = 'STATUS_UPDATE' and a.created_at >= v_start and a.created_at < v_now),
          (select count(*) from lead_activity_log a where a.employee_id = e.id and a.activity_type = 'STATUS_UPDATE' and a.created_at >= v_ystart and a.created_at < v_ynow)),
        'pending', (select count(*) from lead_history h join leads l on l.id = h.lead_id
                     where h.employee_id = e.id and h.is_active and l.current_owner_id = e.id and l.merged_into_lead_id is null
                       and l.status not in ('JUNK') and h.last_call_click_at is not null
                       and (h.outcome_at is null or h.outcome_at < h.last_call_click_at)),
        -- missed = Employee Home v3's "missed reminder": the employee's own reminder due yesterday (IST, earliest one per
        -- lead), on a lead the employee still holds, with nothing done on it since that reminder time.
        'missed', (select count(*) from (
                     select n.lead_id, min(n.reminder_at) as r from lead_notes n
                     where n.employee_id = e.id and n.reminder_at >= v_ystart and n.reminder_at < v_start
                     group by n.lead_id) m
                   join lead_history h on h.lead_id = m.lead_id and h.employee_id = e.id and h.is_active
                   join leads l on l.id = m.lead_id and l.current_owner_id = e.id and l.merged_into_lead_id is null
                   where h.last_activity_at is null or h.last_activity_at < m.r)
      ) order by e.name)
      from employees e
      where e.is_active and e.role in ('employee', 'team_leader')), '[]'::jsonb),
    'engine', jsonb_build_object(
      'added', jsonb_build_array(
        (select count(*) from leads l where l.created_at >= v_start and l.created_at < v_now),
        (select count(*) from leads l where l.created_at >= v_ystart and l.created_at < v_ynow)),
      'assigned', jsonb_build_array(
        (select count(*) from lead_history h where h.assigned_at >= v_start and h.assigned_at < v_now),
        (select count(*) from lead_history h where h.assigned_at >= v_ystart and h.assigned_at < v_ynow)),
      'unowned', (select count(*) from leads l where l.current_owner_id is null and l.merged_into_lead_id is null and l.status <> 'JUNK')),
    'to_verify', jsonb_build_object(
      'visits', (select count(*) from site_visits v where v.event_type <> 'BOOKED' and v.verified_at is null and v.denied_at is null),
      'bookings', (select count(*) from site_visits v where v.event_type = 'BOOKED' and v.verified_at is null and v.denied_at is null))
  );
end;
$$;

revoke all on function public.get_admin_team_today() from public;
revoke all on function public.get_admin_team_today() from anon;
grant execute on function public.get_admin_team_today() to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.get_admin_team_today()', 'EXECUTE') then
    raise exception 'anon can still execute';
  end if;
end $$;

commit;

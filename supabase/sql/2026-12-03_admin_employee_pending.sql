-- DRAFT, NOT APPLIED (2026-12-03 v3, feature/admin-notification-whatsapp). Apply only on the owner's "haan", from an
-- LF copy (git cat-file -p), CR count 0, rolled-back dry run first, at least 2 minutes away from a sweep
-- (:00/:15/:30/:45 IST) and the perf refresh (:37 IST).
-- Why: the Admin WhatsApp message must show each employee's pending work as it is NOW (lead state), not old
-- notifications, each lead in one block only. One light, admin-only, read-only call. Per active sales employee /
-- team leader (deactivated: none). Every block is a list of lead ids (the page de-duplicates across blocks and takes
-- the single id for a deep link). Never a customer's name or number.
--   name / on_leave    the employee's name (greeting) and whether an approved leave covers today (IST)
--   not_called_again   the Work Report's "stuck leads" (view public.stuck_leads, used by get_employee_work_report):
--                      LEAD, not terminal, NOT_CONNECTED, called once, that call 3+ days ago; on top: still the
--                      employee's (active own assignment), not merged, not paused, still in the Leads stage
--   new_data           DATA records untouched in the current assignment (lib/newLeadFilter.ts
--                      isUntouchedInCurrentAssignment) and assigned in the last 7 days (older backlog left out)
--   due                [[lead id, earliest reminder time]] reminders in today's IST day (lib/todayReminders.ts)
--   missed             reminder due yesterday (IST, earliest per lead), nothing done since (= get_admin_team_today)
--   reminded           LEAD leads whose latest reminder set by the employee is already past (any date)
--   snooze             Snooze ending within today's IST day (lib/employeeHome.ts isSnoozeEndingToday)
--   visits             Visit lock still running and ending before the end of today (past / ended locks left out)
--   sla                [[lead_id, status, board_stage, sla_deadline, recycle_count, is_personal_lead, paused_until,
--                        last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at,
--                        first_call_at, first_whatsapp_at], ...] for every active LEAD lead: "calls need a result",
--                      "late follow-ups", "recycle tomorrow" and "new leads" live only in the app (Employee Home
--                      helpers: isQueueable + isPendingResult, calculateSLAStatus with the working calendar,
--                      recyclingTomorrowCutoffFor, queueOrder), so the page runs those same helpers on these fields.
--   Same lead set as the Employee Home: current_owner_id = the employee, that employee's active assignment, not merged.
--   * SECURITY DEFINER, search_path pinned, refuses everyone except is_admin() (active admin / super_admin): 42501.
--   * Reads only; statement_timeout 5 s. EXECUTE revoked from PUBLIC and anon, granted to authenticated only.
-- Rollback: 2026-12-03_admin_employee_pending_rollback.sql (drops it). Back to the 237921f version: apply that
-- commit's copy of this file (git cat-file -p 237921f:supabase/sql/2026-12-03_admin_employee_pending.sql).
begin;

create or replace function public.get_admin_employee_pending()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'Asia/Kolkata')::date;
  v_start timestamptz := ((v_now at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := v_start + interval '1 day';
  v_ystart timestamptz := v_start - interval '1 day';
begin
  if not coalesce((select public.is_admin()), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'generated_at', v_now,
    'members', coalesce((
      with team as (
        select e.id, e.name from employees e where e.is_active and e.role in ('employee', 'team_leader')
      ),
      mine as (
        -- the Employee Home lead set: owned now, through the owner's own active assignment, not merged
        select l.id, l.current_owner_id as emp, l.lead_type, l.status, l.board_stage, l.sla_deadline, l.recycle_count,
               l.is_personal_lead, h.paused_until, h.last_activity_at, h.pause_reason, h.assigned_at, h.outcome_at,
               h.call_count, h.first_call_at, h.first_whatsapp_at, h.last_call_click_at
        from leads l
        join lead_history h on h.lead_id = l.id and h.is_active and h.employee_id = l.current_owner_id
        where l.current_owner_id in (select id from team) and l.merged_into_lead_id is null
      ),
      rem as (
        select n.employee_id as emp, n.lead_id, min(n.reminder_at) as r, (min(n.reminder_at) >= v_start) as is_today
        from lead_notes n
        where n.employee_id in (select id from team) and n.reminder_at >= v_ystart and n.reminder_at < v_end
        group by n.employee_id, n.lead_id, (n.reminder_at >= v_start)
      ),
      lastrem as (
        select n.employee_id as emp, n.lead_id, max(n.reminder_at) as r
        from lead_notes n
        where n.employee_id in (select id from team) and n.reminder_at is not null
        group by n.employee_id, n.lead_id
      )
      select jsonb_agg(jsonb_build_object(
        'employee_id', t.id,
        'name', t.name,
        'on_leave', exists (select 1 from employee_leave_periods p where p.employee_id = t.id and p.start_date <= v_today and (p.end_date is null or p.end_date >= v_today)),
        'not_called_again', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb)
                      from stuck_leads sl join mine m on m.id = sl.lead_id
                      where m.emp = t.id and sl.employee_id = t.id
                        and (m.paused_until is null or m.paused_until <= v_now) and coalesce(m.board_stage, 'LEADS') = 'LEADS'),
        'new_data', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                     where m.emp = t.id and m.lead_type = 'DATA' and m.assigned_at >= v_now - interval '7 days'
                       and coalesce(m.call_count, 0) = 0 and m.first_call_at is null and m.first_whatsapp_at is null and m.outcome_at is null
                       and (m.last_activity_at is null or m.last_activity_at <= m.assigned_at + interval '2 seconds')),
        'due', (select coalesce(jsonb_agg(jsonb_build_array(m.id, rem.r) order by m.id), '[]'::jsonb) from mine m
                join rem on rem.emp = t.id and rem.lead_id = m.id and rem.is_today
                where m.emp = t.id and m.lead_type = 'LEAD'),
        'reminded', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                     join lastrem lr on lr.emp = t.id and lr.lead_id = m.id
                     where m.emp = t.id and m.lead_type = 'LEAD' and lr.r < v_now),
        'missed', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                   join rem on rem.emp = t.id and rem.lead_id = m.id and not rem.is_today
                   where m.emp = t.id and m.lead_type = 'LEAD' and (m.last_activity_at is null or m.last_activity_at < rem.r)),
        'snooze', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                   where m.emp = t.id and m.lead_type = 'LEAD' and m.pause_reason = 'SNOOZE' and m.paused_until >= v_start and m.paused_until < v_end),
        'visits', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                   where m.emp = t.id and m.lead_type = 'LEAD' and coalesce(m.board_stage, 'LEADS') = 'VISIT' and m.pause_reason = 'VISIT_LOCK'
                     and m.paused_until >= v_now and m.paused_until < v_end),
        'sla', (select coalesce(jsonb_agg(jsonb_build_array(m.id, m.status, m.board_stage, m.sla_deadline, m.recycle_count, m.is_personal_lead, m.paused_until,
                        m.last_activity_at, m.pause_reason, m.assigned_at, m.outcome_at, m.call_count, m.last_call_click_at, m.first_call_at, m.first_whatsapp_at) order by m.id), '[]'::jsonb)
                from mine m where m.emp = t.id and m.lead_type = 'LEAD')
      ) order by t.id)
      from team t), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_admin_employee_pending() from public;
revoke all on function public.get_admin_employee_pending() from anon;
grant execute on function public.get_admin_employee_pending() to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.get_admin_employee_pending()', 'EXECUTE') then
    raise exception 'anon can still execute get_admin_employee_pending';
  end if;
end $$;

commit;

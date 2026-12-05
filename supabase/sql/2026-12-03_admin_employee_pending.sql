-- DRAFT, NOT APPLIED (2026-12-03, feature/admin-notification-whatsapp). Apply only on the owner's "haan", from an LF
-- copy (git cat-file -p), CR count 0, rolled-back dry run first, at least 2 minutes away from a sweep
-- (:00/:15/:30/:45 IST) and the perf refresh (:37 IST).
-- Why: the Admin WhatsApp message must show each employee's pending work as it is NOW (lead state), not old
-- notifications. One light, admin-only, read-only call. Per active sales employee / team leader (deactivated: none):
--   not_called_again [n, lead]  the Work Report's "stuck leads" (view public.stuck_leads, used by
--                         get_employee_work_report): LEAD, not terminal (is_lead_terminal), status NOT_CONNECTED,
--                         called exactly once (call_count = 1) and that call 3+ days ago (last_call_click_at). On top,
--                         the lead must still be the employee's (active own assignment), not merged, not paused
--                         (snooze / visit lock) and still in the Leads stage (no follow-up set since).
--   new_leads  [n, lead]  LEAD leads untouched in the current assignment (= lib/newLeadFilter.ts
--                         isUntouchedInCurrentAssignment: no call, no first call / WhatsApp, no outcome, no activity
--                         later than 2 s after the assignment)
--   new_data   [n, lead]  the same for DATA records
--   due        [lead ids] leads with one of the employee's own reminders in today's IST day (lib/todayReminders.ts);
--                         ids so the page can leave out the late ones exactly like the Employee Home does
--   missed     [lead ids] reminder due yesterday (IST, earliest per lead), nothing done since (= get_admin_team_today)
--   reminded   [lead ids] LEAD leads whose latest reminder set by the employee is already in the past (any date):
--                         the page splits "late follow-ups" into "reminder overdue" (missed or reminded) and
--                         "no activity for 3+ days" (no reminder set); the late set itself is unchanged.
--   snooze     [n, lead]  Snooze ending within today's IST day (lib/employeeHome.ts isSnoozeEndingToday)
--   visits     [n, lead]  Visit-lock ending before the end of today (lib/employeeHome.ts isVisitDueToday)
--   sla        [[lead_id, status, board_stage, sla_deadline, recycle_count, is_personal_lead, paused_until,
--                last_activity_at, pause_reason, assigned_at, outcome_at, call_count, last_call_click_at], ...] for
--              every active LEAD lead: "calls need a result" (isQueueable + isPendingResult), "late follow-ups" and
--              "recycle tomorrow" (working calendar: calculateSLAStatus / recyclingTomorrowCutoffFor) live only in the
--              app, so the page runs those same Employee Home helpers on these fields instead of a second SQL
--              definition. "Calls need a result" has no age limit (an old call with no result still counts).
--   lead = the lead id when the count is exactly 1 (for a deep link), otherwise null. Never a customer's name or number.
--   name = the employee's name (the message greeting). Same lead set as the Employee Home: current_owner_id = the employee, that employee's active assignment, not merged.
--   * SECURITY DEFINER, search_path pinned, refuses everyone except is_admin() (active admin / super_admin): 42501.
--   * Reads only; statement_timeout 5 s. EXECUTE revoked from PUBLIC and anon, granted to authenticated only.
-- Rollback: 2026-12-03_admin_employee_pending_rollback.sql.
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
      untouched as (
        select m.* from mine m
        where coalesce(m.call_count, 0) = 0 and m.first_call_at is null and m.first_whatsapp_at is null and m.outcome_at is null
          and (m.last_activity_at is null or m.assigned_at is null or m.last_activity_at <= m.assigned_at + interval '2 seconds')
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
        'not_called_again', (select jsonb_build_array(count(*), case when count(*) = 1 then min(m.id::text) end)
                      from stuck_leads sl join mine m on m.id = sl.lead_id
                      where m.emp = t.id and sl.employee_id = t.id
                        and (m.paused_until is null or m.paused_until <= v_now) and coalesce(m.board_stage, 'LEADS') = 'LEADS'),
        'new_leads', (select jsonb_build_array(count(*), case when count(*) = 1 then min(u.id::text) end) from untouched u where u.emp = t.id and u.lead_type = 'LEAD'),
        'new_data', (select jsonb_build_array(count(*), case when count(*) = 1 then min(u.id::text) end) from untouched u where u.emp = t.id and u.lead_type = 'DATA'),
        'due', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                where m.emp = t.id and m.lead_type = 'LEAD' and exists (select 1 from rem where rem.emp = t.id and rem.lead_id = m.id and rem.is_today)),
        'reminded', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                     join lastrem lr on lr.emp = t.id and lr.lead_id = m.id
                     where m.emp = t.id and m.lead_type = 'LEAD' and lr.r < v_now),
        'missed', (select coalesce(jsonb_agg(m.id order by m.id), '[]'::jsonb) from mine m
                   join rem on rem.emp = t.id and rem.lead_id = m.id and not rem.is_today
                   where m.emp = t.id and m.lead_type = 'LEAD' and (m.last_activity_at is null or m.last_activity_at < rem.r)),
        'snooze', (select jsonb_build_array(count(*), case when count(*) = 1 then min(m.id::text) end) from mine m
                   where m.emp = t.id and m.lead_type = 'LEAD' and m.pause_reason = 'SNOOZE' and m.paused_until >= v_start and m.paused_until < v_end),
        'visits', (select jsonb_build_array(count(*), case when count(*) = 1 then min(m.id::text) end) from mine m
                   where m.emp = t.id and m.lead_type = 'LEAD' and coalesce(m.board_stage, 'LEADS') = 'VISIT' and m.pause_reason = 'VISIT_LOCK' and m.paused_until < v_end),
        'sla', (select coalesce(jsonb_agg(jsonb_build_array(m.id, m.status, m.board_stage, m.sla_deadline, m.recycle_count, m.is_personal_lead, m.paused_until,
                        m.last_activity_at, m.pause_reason, m.assigned_at, m.outcome_at, m.call_count, m.last_call_click_at) order by m.id), '[]'::jsonb)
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

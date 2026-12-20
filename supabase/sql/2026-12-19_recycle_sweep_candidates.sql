-- Recycle sweep, pre-filter in the database (2026-12-19). NOT APPLIED until the user's separate haan.
-- Returns only the leads for which the sweep could do ANYTHING now. It takes no decision: every returned lead goes through
-- the same code as before (lib/calculateSLAStatus.ts). A lead is left out only when one of the rules below proves that the
-- sweep would skip it; anything unclear (missing value, unknown status, two open assignments) is sent.
alter table public.lead_engine_settings add column if not exists recycle_candidates_mode text not null default 'off'
  check (recycle_candidates_mode in ('off', 'shadow', 'on'));

create or replace function public.recycle_sweep_candidates(
  p_now timestamptz,
  p_leave_owners uuid[],      -- owners on leave today: all their leads are sent (the sweep records them)
  p_max_ni int,               -- MAX_NOT_INTERESTED
  p_max_data_attempts int,    -- MAX_DATA_ATTEMPTS
  p_quiet_days int            -- shortest timer: nothing can be due earlier than this after the last result / activity
)
returns jsonb
language sql
stable
security invoker
set search_path = public
set statement_timeout = '20s'
as $$
  with ni as (
    select lead_id, count(*) n, jsonb_agg(assigned_at order by id) assigned
    from lead_history where outcome = 'NOT_INTERESTED' group by lead_id
  ), act as (
    select lead_id, count(*) n, min(paused_until) paused_until, min(call_count) call_count, min(outcome_at) outcome_at, min(last_activity_at) last_activity_at,
      jsonb_agg(jsonb_build_object('id', id, 'assigned_at', assigned_at, 'outcome_at', outcome_at, 'is_active', is_active,
        'sla_warning_sent_at', sla_warning_sent_at, 'assigned_by_type', assigned_by_type, 'call_count', call_count,
        'last_activity_at', last_activity_at, 'paused_until', paused_until, 'pause_reason', pause_reason,
        'pause_expiry_warning_sent_at', pause_expiry_warning_sent_at, 'pause_expired_notified_at', pause_expired_notified_at) order by id) hist
    from lead_history where is_active group by lead_id
  ), x as (
    select l.*, act.hist, coalesce(ni.assigned, '[]'::jsonb) ni_assigned, (
      act.n = 1
      and not (l.current_owner_id = any (p_leave_owners))
      and act.paused_until is null
      and (
        -- personal lead: never
        coalesce(l.is_personal_lead, false)
        -- Data lead already connected / converted: no timer
        or (l.lead_type = 'DATA' and l.status in ('CONNECTED', 'CONVERTED'))
        -- Data lead with calls left
        or (l.lead_type = 'DATA' and l.status in ('NEW', 'NOT_CONNECTED', 'SWITCHED_OFF')
            and coalesce(act.call_count, 0) < p_max_data_attempts and coalesce(ni.n, 0) < p_max_ni)
        -- every clock is younger than the shortest timer (10 minutes to spare), and no repeat Not interested. Not for Data
        -- leads that go by the number of calls: with all calls used they are due at once, whatever the time.
        or (not (coalesce(l.lead_type, 'DATA') = 'DATA' and l.status in ('NEW', 'NOT_CONNECTED', 'SWITCHED_OFF'))
            and (l.status in ('CONNECTED', 'CONVERTED') or coalesce(ni.n, 0) < p_max_ni)
            and (act.outcome_at is null or act.outcome_at > p_now - make_interval(days => p_quiet_days) + interval '10 minutes')
            and (act.last_activity_at is null or act.last_activity_at > p_now - make_interval(days => p_quiet_days) + interval '10 minutes')
            and (l.status <> 'NEW' or l.sla_deadline is null or l.sla_deadline > p_now + interval '10 minutes'))
      )) is true quiet
    from leads l join act on act.lead_id = l.id left join ni on ni.lead_id = l.id
    where l.status <> 'JUNK'
  )
  select jsonb_build_object(
    'total', (select count(*) from x),
    'leads', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'project', project, 'mobile_normalized', mobile_normalized, 'status', status,
      'sla_deadline', sla_deadline, 'recycle_count', recycle_count, 'current_owner_id', current_owner_id, 'lead_type', lead_type,
      'board_stage', board_stage, 'last_unjunked_at', last_unjunked_at, 'is_personal_lead', is_personal_lead,
      'lead_history', hist, 'ni', ni_assigned) order by id) from x where not quiet), '[]'::jsonb)
  )
$$;

-- Service role only (the sweep); it returns phone numbers.
revoke all on function public.recycle_sweep_candidates(timestamptz, uuid[], int, int, int) from public, anon, authenticated;
grant execute on function public.recycle_sweep_candidates(timestamptz, uuid[], int, int, int) to service_role;

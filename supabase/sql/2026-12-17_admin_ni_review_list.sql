-- NI Review (2026-12-17, user-approved A1 design; NOT applied until the user's separate haan).
-- Admin-only, READ-ONLY list of LEAD-type leads whose owner saved Not interested but the lead cannot move on:
--   junk_refused    : LEADS stage, the positive-history guard refused auto-junk in the last 7 days  -> "Stuck: junk refused"
--   followup_timer  : Follow-up/Visit stage, RESTORE_HOLD held the follow-up recycle in the last 7 days -> "Stuck: follow-up timer"
--   ni_followup     : other Not interested on Follow-up/Visit stage                                    -> "Not interested on Follow-up/Visit"
--   personal        : personal lead (never recycled by design)                                         -> "Personal"
-- Moves nothing and changes no rule (NI cooldown, recycle sweep, auto-junk, guards untouched).
-- One call returns the page of rows plus totals per group and per owner; no customer name or number is returned.
create or replace function public.admin_ni_review_list(
  p_limit int default 200,
  p_offset int default 0,
  p_owner uuid default null,
  p_group text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 200), 500));
  v_offset int := greatest(0, coalesce(p_offset, 0));
  v_out jsonb;
begin
  if coalesce(current_employee_role(), '') not in ('admin', 'super_admin') then
    raise exception 'admin_ni_review_list: admin only';
  end if;

  with base as (
    select l.id, l.current_owner_id, l.source, l.status, l.board_stage, l.recycle_count, coalesce(l.is_personal_lead, false) personal,
           h.outcome_at,
           (select max(r.protected_until) from lead_restore_log r where r.lead_id = l.id and r.undone_at is null) protected_until,
           exists (select 1 from lead_guard_events g where g.lead_id = l.id and g.action = 'JUNK_REFUSED'
                   and g.created_at > now() - interval '7 days') junk_refused,
           exists (select 1 from lead_guard_events g where g.lead_id = l.id and g.action = 'RESTORE_HOLD'
                   and g.created_at > now() - interval '7 days') restore_held
    from leads l
    join lead_history h on h.lead_id = l.id and h.is_active and h.employee_id = l.current_owner_id
    where l.lead_type = 'LEAD' and l.status = 'NOT_INTERESTED' and l.merged_into_lead_id is null
  ), g as (
    select b.*,
           case when b.personal then 'personal'
                when b.board_stage is distinct from 'LEADS' and b.restore_held then 'followup_timer'
                when b.board_stage is distinct from 'LEADS' then 'ni_followup'
                when b.junk_refused then 'junk_refused'
           end grp
    from base b
  ), f as (
    select * from g where grp is not null
  ), sel as (
    select * from f
    where (p_owner is null or current_owner_id = p_owner) and (p_group is null or grp = p_group)
  )
  select jsonb_build_object(
    'total', (select count(*) from sel),
    'groups', coalesce((select jsonb_object_agg(grp, n) from (select grp, count(*) n from f where p_owner is null or current_owner_id = p_owner group by grp) x), '{}'::jsonb),
    'owners', coalesce((select jsonb_agg(jsonb_build_object('id', o.current_owner_id, 'name', trim(e.name), 'count', o.n) order by o.n desc, trim(e.name))
                        from (select current_owner_id, count(*) n from f where p_group is null or grp = p_group group by 1) o
                        join employees e on e.id = o.current_owner_id), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
               'lead_id', s.id, 'owner_id', s.current_owner_id, 'owner_name', trim(e.name), 'source', s.source,
               'status', s.status, 'board_stage', s.board_stage, 'recycle_count', s.recycle_count,
               'ni_at', s.outcome_at, 'protected_until', s.protected_until, 'group', s.grp) order by s.outcome_at nulls first, s.id)
             from (select * from sel order by outcome_at nulls first, id limit v_limit offset v_offset) s
             left join employees e on e.id = s.current_owner_id), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$$;

revoke all on function public.admin_ni_review_list(int, int, uuid, text) from public, anon;
grant execute on function public.admin_ni_review_list(int, int, uuid, text) to authenticated;

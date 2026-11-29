-- ROLLBACK for 2026-11-30_admin_team_today.sql (DRAFT, NOT APPLIED). Drops the read-only function; the Admin Home team
-- board then shows shift + workload only, with "—" for calls / results / pending (as designed). LF copy, dry run first.
begin;

drop function if exists public.get_admin_team_today();

do $$
begin
  if exists (select 1 from pg_proc where proname = 'get_admin_team_today' and pronamespace = 'public'::regnamespace) then
    raise exception 'function still exists';
  end if;
end $$;

commit;

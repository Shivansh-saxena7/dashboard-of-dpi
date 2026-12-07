-- System Health "resolved" (2026-12-07). DRAFT, apply only on a separate "haan".
--   * review_note    optional note an Admin/Super Admin writes when marking a group resolved
--   * auto_resolved  true when the app resolved it itself (reviewed_by stays null)
--   * auto_resolve_recovered_anomalies(): run hourly at :10 by pg_cron (after the :05 heartbeat watchdog, away from
--     the :00/:15/:30/:45 sweep and the :37 refresh). Resolves, with a note:
--       a) cron-watchdog:<fn> alerts once <fn> has succeeded again after the alert was last seen
--       b) any group (source + severity) not seen for 14+ days (the page's STALE_DAYS), so old errors stop showing red
--     A problem that comes back logs a NEW unreviewed row (log_anomaly / logAnomaly always insert), so nothing is hidden.
--   * Resolved rows show under "Resolved" with who / when / note (or "Auto-resolved").
-- Additive: two columns (nullable / default false), one new function (not callable by anon/authenticated), one new cron
-- job. RLS unchanged: system_anomaly_log is read/updated only by is_admin() (admin + super_admin).
-- Note: the cron md5 baseline changes after apply (one new job) - expected.
-- Rollback: 2026-12-07_anomaly_resolve_rollback.sql.
begin;

alter table public.system_anomaly_log add column if not exists review_note text;
alter table public.system_anomaly_log add column if not exists auto_resolved boolean not null default false;

create or replace function public.auto_resolve_recovered_anomalies()
returns integer
language plpgsql
security definer
set search_path = public
set statement_timeout = '5s'
as $$
declare
  n_watchdog integer := 0;
  n_stale integer := 0;
begin
  -- a) the watched function succeeded again after the alert was last seen
  update system_anomaly_log a
     set reviewed = true, reviewed_at = now(), reviewed_by = null, auto_resolved = true,
         review_note = format('Auto-resolved: %s succeeded again at %s IST', h.function_name,
                              to_char(h.last_succeeded_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'))
    from cron_heartbeats h
   where not a.reviewed
     and a.source = 'cron-watchdog:' || h.function_name
     and h.last_succeeded_at > coalesce(a.last_seen_at, a.detected_at);
  get diagnostics n_watchdog = row_count;

  -- b) whole groups (source + severity) not seen for 14+ days
  update system_anomaly_log a
     set reviewed = true, reviewed_at = now(), reviewed_by = null, auto_resolved = true,
         review_note = 'Auto-resolved: not seen for 14+ days'
   where not a.reviewed
     and not exists (
       select 1 from system_anomaly_log b
        where not b.reviewed and b.source = a.source and b.severity = a.severity
          and coalesce(b.last_seen_at, b.detected_at) >= now() - interval '14 days');
  get diagnostics n_stale = row_count;

  return n_watchdog + n_stale;
end;
$$;

revoke all on function public.auto_resolve_recovered_anomalies() from public, anon, authenticated;

select cron.schedule('auto-resolve-anomalies-hourly', '10 * * * *', 'select public.auto_resolve_recovered_anomalies();');

commit;

-- READ-ONLY morning check for the night's Sheets backup (parts 1/2/3 at 02:00 / 02:06 / 02:12 IST).
-- Expect: 3 rows, part 1..3, all SUCCESS, finished, no error/discrepancies; heartbeat after 02:12 IST today;
-- sheet row counts (part 1 leads, part 2 history, part 3 notes+visits) = DB counts as of the run (a few new rows
-- after 02:12 can make the DB slightly higher, never lower); all 3 cron runs 'succeeded'.
select jsonb_pretty(jsonb_build_object(
  'parts', (select jsonb_agg(x order by part) from (
      select part, status, to_char(run_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI:SS') run_ist,
             round(extract(epoch from finished_at - run_at), 1) secs, tabs_written, tabs_created,
             total_leads_backed_up, discrepancies, left(coalesce(error, ''), 200) error
        from backup_run_log
       where part is not null and run_at > now() - interval '12 hours') x),
  'heartbeat_ist', (select to_char(last_succeeded_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI:SS')
                      from cron_heartbeats where function_name = 'backup-to-google-sheets'),
  'sheet_rows_per_part', (select jsonb_agg(jsonb_build_object('part', (content::jsonb) ->> 'part',
                              'rows', (select sum(value::int) from jsonb_each_text((content::jsonb) -> 'rows')),
                              'cpu_ms', (content::jsonb) ->> 'cpu_ms_total'))
                            from net._http_response
                           where created > now() - interval '6 hours' and content like '%cpu_ms_total%'),
  'db_rows', jsonb_build_object('leads', (select count(*) from leads), 'history', (select count(*) from lead_history),
                                'notes_plus_visits', (select count(*) from lead_notes) + (select count(*) from site_visits)),
  'cron_runs', (select jsonb_agg(j.jobname || ' ' || to_char(d.start_time at time zone 'Asia/Kolkata', 'HH24:MI') || ' ' || d.status)
                  from cron.job_run_details d join cron.job j using (jobid)
                 where j.jobname like 'backup-to-google-sheets%' and d.start_time > now() - interval '12 hours'),
  'failed_notifications', (select count(*) from notification where type in ('BACKUP_FAILED', 'BACKUP_PARTIAL_FAILURE')
                              and created_at > now() - interval '12 hours')
)) as check;
-- Note: net._http_response keeps responses ~6 h (pg_net TTL): run this before ~08:00 IST for sheet_rows_per_part.
